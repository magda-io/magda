# Third-Party Source Availability

The MAGDA Agent Workspace Docker image includes Sharp, prebuilt libvips and
LibreOffice-kit/WASM. These components retain their own licenses; MAGDA remains
licensed under Apache-2.0.

This document records source locations for the versions selected by DSH
`0.2.1-alpha.1`, installed from the MAGDA maintenance release of
[magda-io/dsh-fork](https://github.com/magda-io/dsh-fork) that this image pins
(`DSH_RELEASE_TAG`, recorded in `/usr/local/share/magda-agent/dsh-source.json`).
That release's page on the fork's
[Releases page](https://github.com/magda-io/dsh-fork/releases) lists what it
changes from the official upstream source.
It is installed at `/usr/local/share/magda-agent/THIRD_PARTY_SOURCES.md`.

The image applies MAGDA's focused optional Chat to Magda browser integration over
five exact fingerprint-checked release artifacts. The base release receipt is
unchanged; patched browser bytes are downstream modifications, not an unmodified
fork release. The complete patch source is retained at
`/usr/local/share/magda-agent/patch-dsh-embed.mjs`; its maintained source and
qualification notes are in [patch-dsh-embed.mjs](./patch-dsh-embed.mjs) and the
[embed integration README](./dsh-client-embed/README.md). No server session format
or authorization API is patched. The image verification reverses only those exact
validated edits before comparing the original release artifact digests.

Source is available from the upstream locations below; no separate release-specific
source manifest is needed to use these references.

## Sharp 0.35.3

License: Apache-2.0.

- [Source and build files](https://github.com/lovell/sharp/tree/1018449164723ba0203c1beffaba0e21f7829c18)
- [Source archive](https://github.com/lovell/sharp/archive/1018449164723ba0203c1beffaba0e21f7829c18.tar.gz)
- Included license: `/usr/local/lib/magda-agent/dsh/node_modules/sharp/LICENSE`.

The architecture-specific `@img/sharp-linux-arm64` or `@img/sharp-linux-x64`
package is also version 0.35.3 and retains its Apache-2.0 license.

## Prebuilt libvips and bundled native dependencies

The image includes `@img/sharp-libvips-linux-arm64@1.3.2` or
`@img/sharp-libvips-linux-x64@1.3.2`, containing libvips 8.18.3 and its native
dependencies.

Licenses: LGPL-3.0-or-later and other component-specific licenses, as documented
by the upstream bundle. Its LGPLv3 licensing uses the "any later version" provision
of LGPLv2/LGPLv2.1 where applicable.

- [Bundle source/build repository at the published package's gitHead](https://github.com/lovell/sharp-libvips/tree/4da6d14c0d59866adfb9d8cf52bcaa53846dc4f6)
- [Build scripts, dependency source downloads and applied patches](https://github.com/lovell/sharp-libvips/blob/4da6d14c0d59866adfb9d8cf52bcaa53846dc4f6/build/posix.sh)
- [Exact bundled dependency versions](https://github.com/lovell/sharp-libvips/blob/4da6d14c0d59866adfb9d8cf52bcaa53846dc4f6/versions.properties)
- [Upstream dependency license summary](https://github.com/lovell/sharp-libvips/blob/4da6d14c0d59866adfb9d8cf52bcaa53846dc4f6/THIRD-PARTY-NOTICES.md)
- [libvips 8.18.3 source](https://github.com/libvips/libvips/tree/3664cfc5dc2c5661288f5bf5a85ccc51c64c1626)
- [libvips 8.18.3 source archive](https://github.com/libvips/libvips/archive/3664cfc5dc2c5661288f5bf5a85ccc51c64c1626.tar.gz)

The bundle's build scripts identify the additional dependency source archives and
patches used with libvips. Use those scripts together with the version list, rather
than the libvips source alone, when obtaining the bundle's source/build materials.

Inside the image, the selected bundle's `README.md` retains its dependency license
summary and `versions.json` records its component versions. Both are under:

```text
/usr/local/lib/magda-agent/dsh/node_modules/@img/sharp-libvips-linux-arm64/
/usr/local/lib/magda-agent/dsh/node_modules/@img/sharp-libvips-linux-x64/
```

Only the directory matching the image architecture is present. Sharp loads the
libvips shared library from that directory; an interface-compatible replacement
can be supplied in a derived image. GPLv3 and LGPLv3 license texts are included at
`/usr/share/common-licenses/GPL-3` and `/usr/share/common-licenses/LGPL-3`.

## LibreOffice-kit and WASM engine 0.1.5-magda.1

Licenses: MPL-2.0, with the separately retained notices and terms for incorporated
third-party components.

The adapter and WASM engine are MAGDA's source-built release
[`v0.1.5-magda.1`](https://github.com/magda-io/dsh-libreoffice-kit/releases/tag/v0.1.5-magda.1)
of [magda-io/dsh-libreoffice-kit](https://github.com/magda-io/dsh-libreoffice-kit),
not the published npm packages. DSH installs both release tarballs by exact URL
and sha512 integrity, and the image build rejects any other `@deepseek-ai`
package that isn't built from the pinned DSH source.

- [Adapter and engine build project](https://github.com/magda-io/dsh-libreoffice-kit/tree/f82a98880acf46ba5c547aa625b14664d3f8ffc7),
  including its [reconstruction and release record](https://github.com/magda-io/dsh-libreoffice-kit/blob/f82a98880acf46ba5c547aa625b14664d3f8ffc7/MAGDA.md)
- [WASM build recipe](https://github.com/magda-io/dsh-libreoffice-kit/blob/f82a98880acf46ba5c547aa625b14664d3f8ffc7/engine/wasm-source/build.mjs)
  and [build container](https://github.com/magda-io/dsh-libreoffice-kit/tree/f82a98880acf46ba5c547aa625b14664d3f8ffc7/engine/wasm-source/container)
- [LibreOffice core source identified by the shipped source receipt](https://github.com/LibreOffice/core/tree/bce0998afefdbc355585ca324285661a2170ba77)
- [LibreOffice core source archive](https://github.com/LibreOffice/core/archive/bce0998afefdbc355585ca324285661a2170ba77.tar.gz)

The image retains the adapter's `LICENSE` and `NOTICE` in
`/usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/libreoffice-kit/`.
The engine package below retains its `licenses/` directory, `prebuilds.json`, and
`sources/`, including the exact core revision, build configuration, recipes and
patches:

```text
/usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/libreoffice-kit-wasm/
```

Obtain the core source at the recorded revision and apply the shipped patches;
use the shipped recipes/configuration for the engine build. These materials are
also included in the release's
[WASM engine package](https://github.com/magda-io/dsh-libreoffice-kit/releases/download/v0.1.5-magda.1/deepseek-ai-libreoffice-kit-wasm-0.1.5-magda.1.tgz),
with the engine build receipt
[`wasm-engine-build-manifest.json`](https://github.com/magda-io/dsh-libreoffice-kit/releases/download/v0.1.5-magda.1/wasm-engine-build-manifest.json).

## dsh-qwen38-local-qol 0.3.9-magda.1.0.1

License: MIT (copyright Yunado), retained in the package's `LICENSE`.

The plugin for Qwen models served locally (#3998) is MAGDA's release
[`magda/0.3.9/1.0.1`](https://github.com/magda-io/dsh-qwen38-local-qol-fork/releases/tag/magda/0.3.9/1.0.1)
of [magda-io/dsh-qwen38-local-qol-fork](https://github.com/magda-io/dsh-qwen38-local-qol-fork),
a fork of [Yunado/dsh-qwen38-local-qol](https://github.com/Yunado/dsh-qwen38-local-qol)
v0.3.9. The image installs the release's package tarball by exact URL and
SHA-256 at:

```text
/usr/local/lib/magda-agent/dsh/node_modules/@deepseek-ai/dsh/node_modules/dsh-qwen38-local-qol/
```

The fork's `MAGDA.md` lists what MAGDA changes from upstream.

## Office Python libraries and fonts

DSH's `office-docx`, `office-pptx` and `office-xlsx` skills run the Python
returned by `load_workspace_dependencies`: a read-only virtual environment at
`/usr/local/lib/magda-agent/primary-runtime/dependencies/python` over Debian's
`/usr/bin/python3`. Its pure-Python libraries are installed at build time from
PyPI wheels pinned by SHA-256 in
[`office-runtime/requirements.txt`](office-runtime/requirements.txt), copied
from DSH `dsh-v0.2.1-alpha.1` `scripts/primary-runtime/lock.json`:

| Distribution        | Version | License      | Source                                                                      |
| ------------------- | ------- | ------------ | --------------------------------------------------------------------------- |
| `python-docx`       | 1.2.0   | MIT          | [python-openxml/python-docx](https://github.com/python-openxml/python-docx) |
| `python-pptx`       | 1.0.2   | MIT          | [scanny/python-pptx](https://github.com/scanny/python-pptx)                 |
| `openpyxl`          | 3.1.5   | MIT          | [openpyxl/openpyxl](https://foss.heptapod.net/openpyxl/openpyxl)            |
| `XlsxWriter`        | 3.2.9   | BSD-2-Clause | [jmcnamara/XlsxWriter](https://github.com/jmcnamara/XlsxWriter)             |
| `typing_extensions` | 4.16.0  | PSF-2.0      | [python/typing_extensions](https://github.com/python/typing_extensions)     |
| `et_xmlfile`        | 2.0.0   | MIT          | [openpyxl/et_xmlfile](https://foss.heptapod.net/openpyxl/et_xmlfile)        |

Each wheel's license and metadata are retained in its `*.dist-info` directory
under `.../dependencies/python/lib/python3.11/site-packages/`. Native
dependencies (`lxml`, `Pillow`, `numpy`, `pandas`) and the fonts the
LibreOffice Kit renders with (`fonts-liberation2`, `fonts-crosextra-carlito`,
`fonts-crosextra-caladea`, `fonts-dejavu-core`) are Debian packages.

## R runtimes, rig and the build toolchain

[rig](https://github.com/r-lib/rig) 0.11.1 (MIT) is installed from its GitHub
release archives, `rig-linux-x86_64-0.11.1.tar.gz` and
`rig-linux-aarch64-0.11.1.tar.gz`, pinned by the SHA-256 digests in the
Dockerfile's `RIG_SHA256_*`. The release publishes no separate checksum file or
attestation; the pins are the digests GitHub records for the release assets.
Only its `bin/rig` executable is kept, at `/usr/local/lib/magda-agent/rig/bin/rig`.

The default R, 4.6.2 (license GPL-2 | GPL-3), is Posit's portable
`manylinux_2_34` build from [rstudio/r-builds](https://github.com/rstudio/r-builds)
(build recipes MIT), downloaded from `cdn.posit.co/r/manylinux_2_34/` and pinned by
the SHA-256 digests in `R_BUILD_SHA256_*`. rig installs it at build time into
`/usr/local/lib/magda-agent/r/R/4.6.2`. It includes R's base and recommended
packages, and bundles shared libraries R links against (for example ICU, cairo,
libcurl and OpenSSL) from the Rocky Linux 9 packages it is built on, as the
rstudio/r-builds recipes show. R's copyright notices are in its `doc` directory
(`COPYING` and `COPYRIGHTS`); the build carries no separate notices for the
bundled libraries, whose sources are those of Rocky Linux 9. R's upstream source
is available from [CRAN](https://cran.r-project.org/src/base/R-4/). Other R versions are downloaded at runtime, from the same
source, into the user's PVC; they are not part of the image.

The compilers, make, pkg-config and development headers of the shared build
toolchain are Debian packages; their sources are in Debian's archive.

No R add-on packages beyond R's recommended packages are preinstalled. Packages
that users install at runtime come from the configured package repository and
keep their own licenses in their installed directories.

## Python and uv

The image's Python is Debian's `python3` package. uv 0.13.6 (Apache-2.0 or MIT)
is copied from Astral's `ghcr.io/astral-sh/uv` image, pinned by digest; its
source is at [astral-sh/uv](https://github.com/astral-sh/uv/tree/0.13.6). Other
Python versions are downloaded at runtime by uv, into the user's PVC: CPython
builds from [python-build-standalone](https://github.com/astral-sh/python-build-standalone)
(build recipes MPL-2.0; CPython under the PSF License, in each installation's
`lib/python3.<minor>/LICENSE.txt`). They are not part of the image. The image build
downloads two such builds for its checks only and doesn't ship them.

## Other notices and maintenance

Upstream DSH's license and third-party notices are retained at
`/usr/local/share/magda-agent/LICENSE` and
`/usr/local/share/magda-agent/THIRD_PARTY_NOTICES.md`. Dependency package notices
are retained in their installed directories. Debian package copyright/source
information is in `/usr/share/doc/<package>/copyright`.

These source directions supplement, rather than replace, the applicable license
texts and copyright notices. Update this document when the selected dependency
versions or source/build references change.
