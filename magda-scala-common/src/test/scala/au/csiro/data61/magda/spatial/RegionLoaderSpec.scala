package au.csiro.data61.magda.spatial

import java.io.File
import java.net.ServerSocket
import java.nio.file.Files
import java.util.concurrent.ConcurrentLinkedQueue

import akka.actor.ActorSystem
import akka.http.scaladsl.Http
import akka.http.scaladsl.model._
import akka.http.scaladsl.model.headers.Location
import akka.stream.ActorMaterializer
import akka.stream.scaladsl.{Sink, Source}
import akka.testkit.TestKit
import akka.util.ByteString
import au.csiro.data61.magda.AppConfig
import com.typesafe.config.{Config, ConfigFactory, ConfigValueFactory}
import org.scalatest.{BeforeAndAfterAll, FunSpec, Matchers}
import spray.json._

import scala.collection.JavaConverters._
import scala.concurrent.{Await, Future, Promise}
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
  @volatile private var brokenFileContent: String = ""
  private val slowFileEnd = Promise[ByteString]()

  private val binding: Http.ServerBinding = Await.result(
    Http()
      .newServerAt("localhost", 0)
      .bindSync { request =>
        val path = request.uri.path.toString
        requests.add(path)
        path match {
          case "/v2.0.0/ELB_2021.ndjson" => HttpResponse(entity = aecRegion)
          case "/v2.1.0/CED_2021.ndjson" => HttpResponse(entity = absRegion)
          case "/broken.ndjson"          => HttpResponse(entity = brokenFileContent)
          case "/slow.ndjson" =>
            HttpResponse(
              entity = HttpEntity.Chunked.fromData(
                ContentTypes.`application/json`,
                Source
                  .single(ByteString(absRegion + "\n"))
                  .concat(Source.fromFuture(slowFileEnd.future))
              )
            )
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
  ): List[JsObject] = loadUrl(cacheDir, s"$baseUrl$path", idField)

  private def loadUrl(
      cacheDir: File,
      url: String,
      idField: String
  ): List[JsObject] =
    Await.result(startLoad(cacheDir, url, idField), 20.seconds)

  private def startLoad(
      cacheDir: File,
      url: String,
      idField: String
  ): Future[List[JsObject]] = {
    implicit val config: Config = AppConfig
      .conf()
      .withValue(
        "regionLoading.cachePath",
        ConfigValueFactory.fromAnyRef(cacheDir.getPath)
      )
    val sources = new RegionSources(
      ConfigFactory.parseMap(
        Map(
          "ELB.url" -> url,
          "ELB.idField" -> idField,
          "ELB.nameField" -> idField,
          "ELB.order" -> "80"
        ).asJava
      )
    ).sources.toList
    RegionLoader(sources)
      .setupRegions()
      .runWith(Sink.seq)
      .map(_.map(_._2).toList)(system.dispatcher)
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

    it("should not keep a file that is empty or can't be read") {
      withCacheDir { dir =>
        List("", "<html></html>").foreach { content =>
          brokenFileContent = content
          Try(load(dir, "/broken.ndjson", "CED_NAME_2021")).isFailure shouldBe true
          dir.listFiles() shouldBe empty
        }

        brokenFileContent = absRegion
        load(dir, "/broken.ndjson", "CED_NAME_2021") shouldBe abs
      }
    }

    it("should fail when the connection is closed during the download") {
      withCacheDir { dir =>
        val server = new ServerSocket(0)
        val response = Future {
          val socket = server.accept()
          socket.getInputStream.read()
          socket.getOutputStream.write(
            s"HTTP/1.1 200 OK\r\nContent-Length: ${absRegion.length * 2}\r\n\r\n$absRegion".getBytes
          )
          socket.getOutputStream.flush()
          Thread.sleep(500)
          socket.close()
        }(system.dispatcher)

        val url = s"http://localhost:${server.getLocalPort}/cut.ndjson"
        Try(loadUrl(dir, url, "CED_NAME_2021")).isFailure shouldBe true
        dir.listFiles() shouldBe empty

        Await.result(response, 10.seconds)
        server.close()
      }
    }

    it("should not use a file whose download was interrupted") {
      withCacheDir { dir =>
        // Get the name of the cached file, then leave what interrupted downloads leave
        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs
        val cached = dir.listFiles().head
        cached.delete()
        def partialFile(name: String, ageInHours: Int): File = {
          val file = new File(s"${cached.getPath}.$name.part")
          Files.write(
            file.toPath,
            (absRegion + absRegion).dropRight(5).getBytes
          )
          file.setLastModified(
            System.currentTimeMillis - ageInHours.hours.toMillis
          )
          file
        }
        partialFile("old", ageInHours = 2)
        // may be a download that another indexer is still busy with
        val recent = partialFile("recent", ageInHours = 0)

        load(dir, "/v2.1.0/CED_2021.ndjson", "CED_NAME_2021") shouldBe abs
        dir.listFiles().toSet shouldBe Set(cached, recent)
      }
    }

    it("should allow two loaders to download the same file at the same time") {
      withCacheDir { dir =>
        val loads = List.fill(2)(
          startLoad(dir, s"$baseUrl/slow.ndjson", "CED_NAME_2021")
        )
        while (requests.size < 2) Thread.sleep(50)
        Thread.sleep(500)
        slowFileEnd.success(ByteString(absRegion))

        loads.foreach(Await.result(_, 20.seconds) shouldBe abs ++ abs)
        dir.listFiles().length shouldBe 1
      }
    }
  }
}
