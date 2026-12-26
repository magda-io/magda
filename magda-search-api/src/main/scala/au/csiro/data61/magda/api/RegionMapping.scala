package au.csiro.data61.magda.api

import com.typesafe.config.{Config, ConfigRenderOptions}
import org.json4s._
import org.json4s.native.JsonMethods._

import scala.io.{Codec, Source}

/**
  * Builds the response of `GET /v0/region-types`: the region types the web
  * client's region filter map uses, each with the URL template of its
  * vector tiles.
  *
  * Precedence:
  *  1. `regionMapping` config (a complete mapping): returned as it is.
  *  2. `regionTileUrlTemplate` config: the built-in mapping with each
  *     region's `server` set to the template, `{layer}` replaced by the
  *     region's `layerName`.
  *  3. Otherwise the built-in mapping with the default template
  *     [[RegionMapping.DefaultTileUrlTemplate]] (the tile service MAGDA
  *     deploys, on the API's own origin).
  */
object RegionMapping {

  val DefaultTileUrlTemplate = "/api/v0/region-tiles/{layer}/{z}/{x}/{y}"

  val RequiredPlaceholders = Seq("{layer}", "{z}", "{x}", "{y}")

  // Characters allowed in a URL (RFC 3986), plus `{` and `}` for placeholders.
  private val UrlChars = """^[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%{}]+$""".r

  /**
    * Checks a tile URL template: an `http(s)://` URL with a host, or a path
    * starting with a single `/`, containing `{layer}`, `{z}`, `{x}` and `{y}`.
    */
  def validateTemplate(template: String): Either[String, String] = {
    val t = template.trim
    val schemeRest =
      Seq("https://", "http://").find(t.startsWith).map(s => t.drop(s.length))
    if (t.isEmpty) {
      Left("it must not be empty")
    } else if (UrlChars.findFirstIn(t).isEmpty) {
      Left("it contains characters that aren't allowed in a URL")
    } else if (schemeRest.isEmpty && !(t.startsWith("/") && !t.startsWith(
                 "//"
               ))) {
      Left(
        "it must be an http(s) URL or a path on the same origin starting with `/`"
      )
    } else if (schemeRest.exists(
                 r => r.isEmpty || r.startsWith("/") || r.startsWith("{")
               )) {
      Left("its URL has no host")
    } else {
      RequiredPlaceholders.filterNot(t.contains) match {
        case Seq() => Right(t)
        case missing =>
          Left(s"it doesn't contain ${missing.mkString(", ")}")
      }
    }
  }

  /**
    * Sets the `server` of every region in `regionWmsMap` to the template,
    * with `{layer}` replaced by the region's `layerName` (a literal
    * replacement). `{z}`, `{x}` and `{y}` are kept for the client. Nothing
    * else changes, and the order of regions and fields is kept.
    */
  def applyTemplate(mappingJson: String, template: String): String = {
    def region(fields: List[JField]): List[JField] =
      fields.collectFirst { case ("layerName", JString(layer)) => layer } match {
        case Some(layer) =>
          fields.map {
            case ("server", _) =>
              ("server", JString(template.replace("{layer}", layer)))
            case other => other
          }
        case None => fields
      }

    val updated = parse(mappingJson) match {
      case JObject(fields) =>
        JObject(fields.map {
          case ("regionWmsMap", JObject(regions)) =>
            (
              "regionWmsMap",
              JObject(regions.map {
                case (key, JObject(props)) => (key, JObject(region(props)))
                case other                 => other
              })
            )
          case other => other
        })
      case other => other
    }
    compact(render(updated))
  }

  def builtInMapping: String =
    Source.fromResource("regionMapping.json")(Codec.UTF8).mkString

  /**
    * The `regionTileUrlTemplate` config value, or the default template when
    * it's absent or blank. Throws `IllegalArgumentException` when invalid.
    */
  def tileUrlTemplate(config: Config): String = {
    val configured =
      if (config.hasPath("regionTileUrlTemplate"))
        Some(config.getString("regionTileUrlTemplate")).filter(_.trim.nonEmpty)
      else None
    configured match {
      case None => DefaultTileUrlTemplate
      case Some(t) =>
        validateTemplate(t) match {
          case Right(valid) => valid
          case Left(reason) =>
            throw new IllegalArgumentException(
              s"Invalid `regionTileUrlTemplate` config `$t`: $reason."
            )
        }
    }
  }

  /** The JSON response of `GET /v0/region-types` for this config. */
  def regionTypesResponse(config: Config): String =
    if (config.hasPath("regionMapping")) {
      config.getObject("regionMapping").render(ConfigRenderOptions.concise())
    } else {
      applyTemplate(builtInMapping, tileUrlTemplate(config))
    }
}
