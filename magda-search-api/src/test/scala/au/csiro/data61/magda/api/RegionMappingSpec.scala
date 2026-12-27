package au.csiro.data61.magda.api

import com.typesafe.config.{Config, ConfigFactory}
import org.scalatest.{FunSpec, Matchers}
import spray.json._
import spray.json.DefaultJsonProtocol._

class RegionMappingSpec extends FunSpec with Matchers {

  private val layers = Seq(
    "STE" -> "STE_2021",
    "SA1" -> "SA1_2021",
    "SA2" -> "SA2_2021",
    "SA3" -> "SA3_2021",
    "SA4" -> "SA4_2021",
    "LGA" -> "LGA_2023",
    "ELB" -> "CED_2021",
    "POA" -> "POA_2021"
  )

  private def config(hocon: String): Config =
    ConfigFactory.parseString(hocon)

  private def regions(json: String): Map[String, JsValue] =
    json.parseJson.asJsObject.fields("regionWmsMap").asJsObject.fields

  private def servers(json: String): Map[String, String] =
    regions(json).map {
      case (key, v) =>
        key -> v.asJsObject.fields("server").asInstanceOf[JsString].value
    }

  // region keys in the order they appear in the JSON text
  private def regionOrder(json: String): Seq[String] = {
    val keys = regions(json).keys.toSeq
    keys.sortBy(k => json.indexOf("\"" + k + "\""))
  }

  private val builtIn = RegionMapping.builtInMapping

  describe("default region mapping") {
    it("points every region at the local tile service") {
      val json = RegionMapping.regionTypesResponse(config(""))
      servers(json) shouldEqual layers.map {
        case (key, layer) => key -> s"/api/v0/region-tiles/$layer/{z}/{x}/{y}"
      }.toMap
    }

    it("doesn't refer to tiles.magda.io") {
      RegionMapping.regionTypesResponse(config("")) should not include "tiles.magda.io"
      builtIn should not include "tiles.magda.io"
    }

    it("credits the ABS for the boundaries of every region") {
      regions(RegionMapping.regionTypesResponse(config(""))).values.foreach {
        region =>
          region.asJsObject.fields("attribution").convertTo[String] should
            include("DATA_LICENSES.md\">ABS</a>")
      }
    }

    it("identifies electoral divisions by the field the region index uses") {
      val elb =
        regions(RegionMapping.regionTypesResponse(config("")))("ELB").asJsObject
      val source = ConfigFactory
        .parseResources("common.conf")
        .getConfig("regionSources.ELB")
      elb.fields("regionProp") shouldEqual JsString(source.getString("idField"))
      elb.fields("nameProp") shouldEqual JsString(source.getString("nameField"))
    }

    it("treats a blank template as absent") {
      servers(
        RegionMapping
          .regionTypesResponse(config("""regionTileUrlTemplate = "  " """))
      )("SA2") shouldEqual "/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}"
    }
  }

  describe("regionTileUrlTemplate") {
    val template = "/magda/api/v0/region-tiles/{layer}/{z}/{x}/{y}"
    val json = RegionMapping.regionTypesResponse(
      config(s"""regionTileUrlTemplate = "$template" """)
    )

    it("replaces {layer} for every region and keeps {z}/{x}/{y}") {
      servers(json) shouldEqual layers.map {
        case (key, layer) =>
          key -> s"/magda/api/v0/region-tiles/$layer/{z}/{x}/{y}"
      }.toMap
    }

    it("changes nothing but `server`, and keeps the order") {
      val original = regions(builtIn)
      val updated = regions(json)
      updated.keySet shouldEqual original.keySet
      original.foreach {
        case (key, v) =>
          (updated(key).asJsObject.fields - "server") shouldEqual (v.asJsObject.fields - "server")
      }
      regionOrder(json) shouldEqual regionOrder(builtIn)
      regionOrder(json) shouldEqual layers.map(_._1)
      val top = json.parseJson.asJsObject.fields
      top("comments") shouldEqual builtIn.parseJson.asJsObject
        .fields("comments")
    }

    it("supports an external template with the old `.pbf` form") {
      val external = RegionMapping.regionTypesResponse(
        config(
          """regionTileUrlTemplate = "https://my-tiles.example.com/{layer}/{z}/{x}/{y}.pbf" """
        )
      )
      servers(external)("POA") shouldEqual "https://my-tiles.example.com/POA_2021/{z}/{x}/{y}.pbf"
    }

    it("replaces {layer} literally") {
      val out = RegionMapping.applyTemplate(
        builtIn,
        "https://t.example.com/$1/{layer}/x{layer}/{z}/{x}/{y}?a=[b]"
      )
      servers(out)("STE") shouldEqual "https://t.example.com/$1/STE_2021/xSTE_2021/{z}/{x}/{y}?a=[b]"
    }
  }

  describe("an explicit regionMapping") {
    val mapping =
      """regionMapping {
        |  regionWmsMap {
        |    STE {
        |      layerName = "FID_STE_2011_AUST"
        |      server = "https://tiles.magda.io/FID_STE_2011_AUST/{z}/{x}/{y}.pbf"
        |    }
        |  }
        |}""".stripMargin

    it("is returned as it is, even with a template") {
      Seq(
        mapping,
        mapping + "\nregionTileUrlTemplate = \"/x/{layer}/{z}/{x}/{y}\""
      ).foreach { hocon =>
        val json = RegionMapping.regionTypesResponse(config(hocon))
        servers(json) shouldEqual Map(
          "STE" -> "https://tiles.magda.io/FID_STE_2011_AUST/{z}/{x}/{y}.pbf"
        )
      }
    }

    it("isn't validated against the template rules") {
      noException should be thrownBy RegionMapping.regionTypesResponse(
        config(mapping + "\nregionTileUrlTemplate = \"not a url\"")
      )
    }
  }

  describe("template validation") {
    it("accepts http(s) URLs and same-origin paths") {
      Seq(
        "/api/v0/region-tiles/{layer}/{z}/{x}/{y}",
        "/a/b/api/v0/region-tiles/{layer}/{z}/{x}/{y}",
        "https://tiles.example.com/{layer}/{z}/{x}/{y}.pbf",
        "http://localhost:3000/{layer}/{z}/{x}/{y}"
      ).foreach { t =>
        RegionMapping.validateTemplate(t) shouldEqual Right(t)
      }
    }

    it("rejects invalid templates") {
      Seq(
        "",
        "api/v0/region-tiles/{layer}/{z}/{x}/{y}",
        "//tiles.example.com/{layer}/{z}/{x}/{y}",
        "javascript:alert(1)/{layer}/{z}/{x}/{y}",
        "ftp://tiles.example.com/{layer}/{z}/{x}/{y}",
        "https:///{layer}/{z}/{x}/{y}",
        "https://{layer}/{z}/{x}/{y}",
        "/api/v0/region-tiles/{layer}/{z}/{x}",
        "/api/v0/region-tiles/STE_2021/{z}/{x}/{y}",
        "/tiles/{layer}/{z}/{x}/{y} x",
        "/tiles/\"{layer}\"/{z}/{x}/{y}",
        "/tiles/<{layer}>/{z}/{x}/{y}"
      ).foreach { t =>
        withClue(t) {
          RegionMapping.validateTemplate(t).isLeft shouldBe true
        }
      }
    }

    it("stops startup with an invalid configured template") {
      val e = the[IllegalArgumentException] thrownBy RegionMapping
        .regionTypesResponse(
          config(
            """regionTileUrlTemplate = "https://tiles.example.com/{z}/{x}/{y}" """
          )
        )
      e.getMessage should include("{layer}")
    }
  }
}
