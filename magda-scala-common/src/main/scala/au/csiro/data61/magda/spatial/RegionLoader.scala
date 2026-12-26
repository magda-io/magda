package au.csiro.data61.magda.spatial

import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, StandardCopyOption}
import java.security.MessageDigest
import java.util.UUID
import akka.actor.ActorSystem
import akka.http.scaladsl.Http
import akka.http.scaladsl.client.RequestBuilding
import akka.http.scaladsl.model._
import akka.stream.Materializer
import akka.stream.scaladsl.FileIO
import akka.stream.scaladsl.JsonFraming
import akka.stream.scaladsl.{Sink, Source}
import spray.json.JsObject
import spray.json._
import scala.concurrent.Future
import scala.concurrent.duration._
import com.typesafe.config.Config
import scala.util.{Failure, Success}
import au.csiro.data61.magda.util.RichConfig._

trait RegionLoader {
  def setupRegions(): Source[(RegionSource, JsObject), _]
}

object RegionLoader {

  def apply(
      regionSources: List[RegionSource]
  )(implicit config: Config, system: ActorSystem, materializer: Materializer) =
    new FileRegionLoader(regionSources)
}

class FileRegionLoader(regionSources: List[RegionSource])(
    implicit val config: Config,
    implicit val system: ActorSystem,
    implicit val materializer: Materializer
) extends RegionLoader {
  implicit val ec = system.dispatcher
  val pool = Http().superPool[Int]()

  val fileProcessingParallelism =
    config.getOptionalInt("regionLoader.fileProcessingParallelism").getOrElse(1)

  def sendRequestWithRedirects(
      uri: Uri,
      maxRedirects: Int = 5
  ): Future[HttpResponse] = {
    def requestLoop(
        currentUri: Uri,
        remainingRedirects: Int
    ): Future[HttpResponse] = {
      val request = RequestBuilding.Get(currentUri.toString)
      Source
        .single((request, 0))
        .via(pool)
        .runWith(Sink.head)
        .flatMap {
          case (Success(response), _) =>
            response.status match {
              case StatusCodes.MovedPermanently | StatusCodes.Found |
                  StatusCodes.SeeOther | StatusCodes.TemporaryRedirect |
                  StatusCodes.PermanentRedirect if remainingRedirects > 0 =>
                response.header[headers.Location] match {
                  case Some(locationHeader) =>
                    val newUri = locationHeader.uri
                    response.discardEntityBytes() // Clean up response entity
                    requestLoop(newUri, remainingRedirects - 1)
                  case None =>
                    Future.failed(
                      new RuntimeException(
                        "Redirect response missing Location header"
                      )
                    )
                }
              case _ => Future.successful(response)
            }
          case (Failure(exception), _) =>
            Future.failed(exception)
        }
    }
    requestLoop(uri, maxRedirects)
  }

  /**
    * The file name includes a hash of the source URL, so that a file cached from another URL
    * (e.g. by an older version, with different boundaries & property names) is never used.
    */
  private def getCacheFile(regionSource: RegionSource): File = {
    val urlHash = MessageDigest
      .getInstance("SHA-256")
      .digest(regionSource.url.toString.getBytes(StandardCharsets.UTF_8))
      .take(8)
      .map("%02x".format(_))
      .mkString
    new File(
      s"${config.getString("regionLoading.cachePath")}/${regionSource.name}-${urlHash}.json"
    )
  }

  /** Files that were written to recently may belong to another indexer that is still downloading */
  private def deleteInterruptedDownloads(cacheFile: File): Unit = {
    val oneHourAgo = System.currentTimeMillis - 1.hour.toMillis
    Option(cacheFile.getParentFile.listFiles())
      .getOrElse(Array.empty)
      .filter(
        file =>
          file.getName.startsWith(cacheFile.getName) &&
            file.getName.endsWith(".part") &&
            file.lastModified < oneHourAgo
      )
      .foreach(_.delete())
  }

  def loadABSRegions(regionSource: RegionSource): Future[File] = {

    val file = getCacheFile(regionSource)

    if (file.exists()) {
      system.log.info(
        "Found shapes for region {} at {}, loading from there",
        regionSource.name,
        file.getPath
      )
      Future(file)
    } else {
      system.log.info(
        "Could not find shapes for {} at {}, loading from {} and caching to {} instead",
        regionSource.name,
        file.getPath,
        regionSource.url,
        file.getPath
      )
      file.getParentFile.mkdirs()
      deleteInterruptedDownloads(file)
      // Download to another name first, so that an interrupted download isn't taken for a cached file.
      // The name is unique, as another indexer may use the same folder.
      val downloadFile = new File(s"${file.getPath}.${UUID.randomUUID()}.part")

      system.log.info("Indexing regions from {}", regionSource.url)

      sendRequestWithRedirects(regionSource.url.toString)
        .flatMap { response =>
          if (response.status == StatusCodes.OK) {
            val fileSink = FileIO.toPath(downloadFile.toPath())
            response.entity.withoutSizeLimit().dataBytes.runWith(fileSink)
          } else {
            response.discardEntityBytes()
            Future.failed(
              new RuntimeException(
                s"Failed to download ${regionSource.url}: the server responded with ${response.status}"
              )
            )
          }
        }
        .flatMap { ioResult =>
          if (!ioResult.wasSuccessful) {
            Future.failed(
              new RuntimeException(
                s"Failed to write file: ${ioResult.getError.getMessage}"
              )
            )
          } else if (ioResult.count == 0) {
            Future.failed(
              new RuntimeException(
                s"Failed to download ${regionSource.url}: the file is empty"
              )
            )
          } else {
            Files.move(
              downloadFile.toPath,
              file.toPath,
              StandardCopyOption.ATOMIC_MOVE
            )
            Future.successful(file)
          }
        }
        .recover {
          case e: Throwable =>
            system.log.info(
              "Encountered error {} while downloading shapes for {}, deleting {}",
              e.getMessage,
              regionSource.name,
              downloadFile.getPath
            )
            downloadFile.delete()
            throw e
        }
    }
  }

  override def setupRegions(): Source[(RegionSource, JsObject), _] = {
    Source(regionSources)
      .mapAsyncUnordered(fileProcessingParallelism)(
        regionSource => loadABSRegions(regionSource).map((_, regionSource))
      )
      .flatMapConcat {
        case (file, regionSource) =>
          val splitFlow = JsonFraming.objectScanner(Int.MaxValue)

          FileIO
            .fromPath(file.toPath(), 262144)
            .via(splitFlow)
            .map(byteString => byteString.decodeString("UTF-8"))
            .map(string => string.parseJson)
            .map(jsValue => (regionSource, jsValue.asJsObject))
            .recover {
              case ex: Exception =>
                system.log.error(
                  s"region file processing failed: ${ex.getMessage}"
                )
                // It can't be read, so download it again next time
                file.delete()
                throw ex
            }
      }
  }
}
