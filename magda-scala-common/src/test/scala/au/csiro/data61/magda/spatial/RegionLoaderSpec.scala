package au.csiro.data61.magda.spatial

import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentLinkedQueue

import akka.actor.ActorSystem
import akka.http.scaladsl.Http
import akka.http.scaladsl.model._
import akka.http.scaladsl.model.headers.Location
import akka.stream.ActorMaterializer
import akka.stream.scaladsl.Sink
import akka.testkit.TestKit
import au.csiro.data61.magda.AppConfig
import com.typesafe.config.{Config, ConfigFactory, ConfigValueFactory}
import org.scalatest.{BeforeAndAfterAll, FunSpec, Matchers}
import spray.json._

import scala.collection.JavaConverters._
import scala.concurrent.Await
import scala.concurrent.duration._
import scala.util.Try

class RegionLoaderSpec extends FunSpec with Matchers with BeforeAndAfterAll {

  implicit val system: ActorSystem =
    ActorSystem("RegionLoaderSpec", AppConfig.conf())
  implicit val materializer: ActorMaterializer = ActorMaterializer()

  private val aecRegion =
    """{"type":"Feature","properties":{"Elect_div":"Banks"},"geometry":null}"""
  private val absRegion =
    """{"type":"Feature","properties":{"CED_NAME_2021":"Banks"},"geometry":null}"""

  private val requests = new ConcurrentLinkedQueue[String]()
  @volatile private var missingFileStatus: StatusCode = StatusCodes.NotFound

  private val binding: Http.ServerBinding = Await.result(
    Http()
      .newServerAt("localhost", 0)
      .bindSync { request =>
        val path = request.uri.path.toString
        requests.add(path)
        path match {
          case "/v2.0.0/ELB_2021.ndjson" => HttpResponse(entity = aecRegion)
          case "/v2.1.0/CED_2021.ndjson" => HttpResponse(entity = absRegion)
          case "/redirect" =>
            HttpResponse(
              StatusCodes.Found,
              headers = List(Location(s"$baseUrl/v2.1.0/CED_2021.ndjson"))
            )
          case _ =>
            // a JSON body, so that it could be mistaken for a region
            HttpResponse(missingFileStatus, entity = absRegion)
        }
      },
    10.seconds
  )
  private def baseUrl: String =
    s"http://localhost:${binding.localAddress.getPort}"

  override def afterAll(): Unit = {
    TestKit.shutdownActorSystem(system)
  }

  private def withCacheDir(test: File => Unit): Unit = {
    val dir = Files.createTempDirectory("region-loader-spec").toFile
    requests.clear()
    try test(dir)
    finally {
      dir.listFiles().foreach(_.delete())
      dir.delete()
    }
  }

  private def load(
      cacheDir: File,
      path: String,
      idField: String
  ): List[JsObject] = {
    implicit val config: Config = AppConfig
      .conf()
      .withValue(
        "regionLoading.cachePath",
        ConfigValueFactory.fromAnyRef(cacheDir.getPath)
      )
    val sources = new RegionSources(
      ConfigFactory.parseMap(
        Map(
          "ELB.url" -> s"$baseUrl$path",
          "ELB.idField" -> idField,
          "ELB.nameField" -> idField,
          "ELB.order" -> "80"
        ).asJava
      )
    ).sources.toList
    Await
      .result(
        RegionLoader(sources).setupRegions().runWith(Sink.seq),
        20.seconds
      )
      .map(_._2)
      .toList
  }

  private val abs = List(absRegion.parseJson.asJsObject)
  private val aec = List(aecRegion.parseJson.asJsObject)

  describe("The region file cache") {
    it("should not use a file cached by an older version for the same region") {
      withCacheDir { dir =>
        // Older versions named the file after the region type only
        Files.write(new File(dir, "ELB.json").toPath, aecRegion.getBytes)

        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs
      }
    }

    it("should download the file again when the source URL changes") {
      withCacheDir { dir =>
        load(dir, "/v2.0.0/ELB_2021.ndjson", "Elect_div") shouldBe aec
        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs
      }
    }

    it("should download the file only once while the source URL is the same") {
      withCacheDir { dir =>
        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs
        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs

        requests.asScala.toList shouldBe List("/v2.1.0/CED_2021.ndjson")
      }
    }

    it("should follow redirects") {
      withCacheDir { dir =>
        load(dir, "/redirect", "CED_NAME_2021") shouldBe abs
      }
    }

    it("should fail on an HTTP error and not cache the response") {
      withCacheDir { dir =>
        List(StatusCodes.NotFound, StatusCodes.ServiceUnavailable).foreach {
          status =>
            missingFileStatus = status
            val error =
              Try(load(dir, "/missing.ndjson", "CED_NAME_2021")).failed.get
            error.getMessage should include(status.intValue.toString)
            error.getMessage should include("/missing.ndjson")
            dir.listFiles() shouldBe empty
        }

        // works as soon as the file is there
        missingFileStatus = StatusCodes.OK
        load(dir, "/missing.ndjson", "CED_NAME_2021") shouldBe abs
      }
    }
  }
}
