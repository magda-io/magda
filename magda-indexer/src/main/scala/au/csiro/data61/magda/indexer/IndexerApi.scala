package au.csiro.data61.magda.indexer

import akka.actor.ActorSystem
import akka.http.scaladsl.model.StatusCodes
import akka.http.scaladsl.server.Directives._
import au.csiro.data61.magda.api.BaseMagdaApi
import au.csiro.data61.magda.client.{AuthApiClient, RegistryExternalInterface}
import au.csiro.data61.magda.indexer.crawler.{Crawler, CrawlerApi}
import au.csiro.data61.magda.indexer.external.registry.WebhookApi
import au.csiro.data61.magda.indexer.external.registry.DatasetApi
import au.csiro.data61.magda.indexer.search.SearchIndexer
import com.typesafe.config.Config
import akka.http.scaladsl.marshallers.sprayjson.SprayJsonSupport._
import spray.json.{JsArray, JsNull, JsObject, JsString, JsTrue}

import scala.util.{Failure, Success}

class IndexerApi(
    crawler: Crawler,
    indexer: SearchIndexer,
    authApiClient: AuthApiClient,
    registryInterface: RegistryExternalInterface
)(
    implicit system: ActorSystem,
    config: Config
) extends BaseMagdaApi
    with Protocols {
  implicit val ec = system.dispatcher
  override def getLogger = system.log

  val crawlerRoutes = new CrawlerApi(crawler, indexer, authApiClient).routes
  val hookRoutes = new WebhookApi(indexer, registryInterface).routes

  val datasetRoutes =
    new DatasetApi(indexer, authApiClient, registryInterface).routes

  /**
    * @apiDefine GenericError
    * @apiError (Error 500) {String} ResponseBody Respone body will contain further information on the error in free text format.
    */

  val routes =
    magdaRoute {
      pathPrefix("v0") {
        pathPrefix("dataset") {
          datasetRoutes
        } ~
          pathPrefix("reindex") {
            crawlerRoutes
          } ~ path("registry-hook") {
          hookRoutes
        } ~ pathPrefix("status") {
          path("live") {
            get {
              complete(StatusCodes.OK, JsObject("live" -> JsTrue))
            }
          } ~
            // Regions are loaded in the background, which may take long time (30 mins) depends on config.
            // The indexer is ready before that. `missingRegionTypes` lists the region types that aren't loaded yet.
            // It's `null` if that isn't known, e.g. because the search engine can't be reached.
            path("ready") {
              get {
                if (indexer.isReady) {
                  onComplete(indexer.missingRegionTypes()) { result =>
                    val missingRegionTypes = result match {
                      case Success(types) =>
                        JsArray(types.map(JsString(_)).toVector)
                      case Failure(e) =>
                        getLogger.warning(
                          "Failed to get the missing region types: {}",
                          e.getMessage
                        )
                        JsNull
                    }
                    complete(
                      StatusCodes.OK,
                      JsObject(
                        "ready" -> JsTrue,
                        "missingRegionTypes" -> missingRegionTypes
                      )
                    )
                  }
                } else {
                  complete(StatusCodes.ServiceUnavailable, "not ready")
                }
              }
            }
        }
      }
    }
}
