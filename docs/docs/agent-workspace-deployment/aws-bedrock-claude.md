# Claude on AWS Bedrock for the Agent Workspace

How to serve an Anthropic Claude model from **AWS Bedrock** through LLM Services' bundled LiteLLM, as the Agent Workspace's model or as an additional model. The example is Claude Opus 5.5 with **Australia-only inference** (`ap-southeast-2`).

**Needs magda 8.0.0-alpha.1 or later.** alpha.1 bundles LiteLLM 1.111.1 and adds `providerParams`:

- With alpha.0's LiteLLM 1.83.14, Claude models that use adaptive thinking reject every request that carries a reasoning effort ([#3979](https://github.com/magda-io/magda/issues/3979)).
- alpha.0 also can't set a Bedrock route's region ([#3978](https://github.com/magda-io/magda/issues/3978)).

**Checked so far:**

- **Through LiteLLM's `/v1/responses` streaming route** (the one LLM Services uses): streaming with usage, tool calls, image input, and reasoning efforts `low` to `max`.
- **End to end, on a GKE deployment:** Workspace turns with session titles, and measured usage ([GKE qualification investigation](../../investigations/v8-agent-workspace-gke-qualification.md)).

**Not covered yet:** another Bedrock model family, or a Bedrock feature not listed here; run your own checks for those (see [Check it](#6-check-it)). The provider-qualified route of the [main guide](../agent-workspace-deployment.md#llm-access-profiles-and-usage) remains OpenAI Responses streaming.

Related guides: [Agent Workspace on GKE](./gke.md) and [F5 NGINX Ingress Controller](./f5-nginx-ingress.md).

## 1. Choose the model and inference profile

Claude models on Bedrock are invoked through **inference profiles**: `<geo>.anthropic.<model>`, e.g. `au.anthropic.claude-opus-5-5` (Australia), `apac.…`, `us.…` or `global.…`. The prefix decides where requests are processed, which matters for data-residency requirements. Call the profile from a region in its geography (`ap-southeast-2` for `au.`).

Confirm the profile works before configuring Magda. A Bedrock API key is used as a bearer token:

```bash
AWS_BEARER_TOKEN_BEDROCK="<bedrock-api-key>" \
aws bedrock-runtime converse --region ap-southeast-2 \
  --model-id au.anthropic.claude-opus-5-5 \
  --messages '[{"role":"user","content":[{"text":"Reply with OK."}]}]' \
  --inference-config '{"maxTokens":10}' --query '{stop:stopReason,usage:usage}'
```

A restricted API key may not be allowed `bedrock:ListInferenceProfiles`; one `converse` call is enough to confirm access.

## 2. Credential: a Bedrock API key

LiteLLM reads one provider credential, through the fixed environment variable `LITELLM_PROVIDER_API_KEY`, from `llm-services.litellm.providerSecret` (default: Secret `litellm-provider`, key `api-key`). For Bedrock it sends that key as `Authorization: Bearer <key>`, so a **Bedrock API key** is all it needs. No IAM access keys are required.

```bash
kubectl -n <magda-namespace> create secret generic litellm-provider \
  --from-literal=api-key="$BEDROCK_API_KEY"
```

- **Keep the key out of values files.**
- **From CI:** pass the key through an environment variable, not inline in the script, and pipe `kubectl create secret … --dry-run=client -o yaml | kubectl apply -f -` so the step is idempotent.
- **Rotating the key:** LiteLLM reads it at startup, so restart it afterwards (`kubectl rollout restart deploy/litellm`).
- **One Secret for all routes:** every bundled route uses this one Secret, so all served models must be reachable with this credential.

## 3. Configure the model

```yaml
global:
  llmServices:
    enabled: true
    defaultModel:
      alias: magda-agent-default
      providerModel: bedrock/au.anthropic.claude-opus-5-5
      providerParams:
        aws_region_name: ap-southeast-2
      displayName: Claude Opus 5.5
      contextWindow: 1000000
      maxTokens: 128000
      imageInput: true
      reasoningEfforts:
        { low: low, medium: medium, high: high, xhigh: xhigh, max: max }
      reasoningEffort: medium
```

- **`providerModel: bedrock/<inference-profile-id>`**
- **`providerParams.aws_region_name`.** Without it, LiteLLM takes the region from an ARN model id, then `AWS_REGION_NAME`/`AWS_REGION`, then `us-west-2`. The bundled chart doesn't set those variables, so the request goes to `us-west-2` and Bedrock answers "The provided model identifier is invalid". On alpha.0, which has no `providerParams`, an inference-profile ARN as `providerModel` (`bedrock/arn:aws:bedrock:ap-southeast-2:<account>:inference-profile/au.anthropic.claude-opus-5-5`) supplies the region instead.
- **`contextWindow` and `maxTokens`.** Take them from the model's Bedrock documentation (for Claude Opus 5.5, 1,000,000 and 128,000).
- **`imageInput: true`.** Claude models accept images.
- **Reasoning.** Claude Opus 5.5 uses adaptive thinking with an effort of `low`, `medium`, `high`, `xhigh` or `max`, which LiteLLM 1.111.1 sends as `thinking: {type: adaptive}` with `output_config.effort`.
  - The map above is the same as the default levels, written out for clarity.
  - For a model that doesn't reason, use `reasoningEfforts: false` and `reasoningEffort: ""`.
- **Don't put credentials in `providerParams`.** The render refuses anything that looks like one, as well as `model`, `api_key` and `reasoning_effort`.

The same fields work for an entry in `additionalModels`.

## 4. Grant access

Nothing is granted automatically. Follow [LLM access profiles and usage](../agent-workspace-deployment.md#llm-access-profiles-and-usage):

1. give users **Agent Workspace Users**;
2. create an enabled access profile covering the alias, marked **Public** or attached to the users' org unit.

Claude models are relatively expensive, so consider per-user daily, weekly or monthly token limits on the profile. Administrators bypass profiles and limits, so check access with an ordinary user.

## 5. Network

LiteLLM calls `bedrock-runtime.<region>.amazonaws.com` over HTTPS, so its Pod needs outbound internet. On a private GKE cluster that means Cloud NAT. The chart's LiteLLM NetworkPolicy restricts only ingress.

## 6. Check it

**LiteLLM.** From the LLM Services Pod, send one tiny Responses request to LiteLLM and check that it ends with `response.completed` and usage. Print only the status and usage, never the model's output:

```bash
kubectl -n <magda-namespace> exec deploy/llm-services -- node -e '
(async()=>{const r=await fetch(process.env.LITELLM_URL.replace(/\/$/,"")+"/v1/responses",{method:"POST",
headers:{"content-type":"application/json",authorization:"Bearer "+process.env.LITELLM_MASTER_KEY},
body:JSON.stringify({model:"magda-agent-default",stream:true,input:"Reply with OK.",max_output_tokens:256,reasoning:{effort:"low"}})});
const t=await r.text();const done=t.split("\n").filter(l=>l.startsWith("data:")).map(l=>{try{return JSON.parse(l.slice(5))}catch{}}).find(e=>e&&e.type==="response.completed");
console.log(r.status,done?"completed":"NOT completed",JSON.stringify(done&&done.response.usage))})()'
```

**A Workspace.**

- An ordinary user with access sends a one-word turn. Check that it streams and the session gets a title (titles are a separate request).
- Then check the turn's usage on **Settings → LLM Services → My Usage**, or with `GET /api/v0/llm/usage/me/daily`. It should be counted as **measured** tokens; non-zero `estimatedTokens` means a stream ended without usage.

**Troubleshooting:**

| Symptom                                                       | Likely cause                                                                                                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `BedrockException … The provided model identifier is invalid` | the route has no region and went to `us-west-2`: set `providerParams.aws_region_name`                        |
| `"thinking.type.enabled" is not supported for this model`     | LiteLLM older than 1.111.1 (magda alpha.0): upgrade, or use `reasoningEfforts: false`                        |
| `AccessDeniedException`                                       | the API key isn't allowed to invoke the model or inference profile in that region                            |
| model list empty for a user                                   | no covering, enabled access profile, or the decision cache (`llm-services.decisionCacheSeconds`, up to 30 s) |
| Workspace turns stall or arrive all at once                   | an ingress buffering responses on `/api/v0/llm/`; see the [F5 guide](./f5-nginx-ingress.md)                  |
