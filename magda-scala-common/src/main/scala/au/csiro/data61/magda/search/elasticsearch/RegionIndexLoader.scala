package au.csiro.data61.magda.search.elasticsearch

import akka.actor.ActorSystem
import akka.pattern.after
import akka.stream.Materializer
import akka.stream.scaladsl.{Sink, Source}
import au.csiro.data61.magda.spatial.{RegionLoader, RegionSource, RegionSources}
import au.csiro.data61.magda.util.RichConfig._
import com.sksamuel.elastic4s.ElasticDsl._
import com.sksamuel.elastic4s.requests.indexes.IndexMappings
import com.sksamuel.elastic4s.requests.indexes.PutMappingResponse
import com.sksamuel.elastic4s.requests.indexes.admin.RefreshIndexResponse
import com.sksamuel.elastic4s.{ElasticClient, RequestFailure, RequestSuccess}
import com.typesafe.config.Config

import scala.concurrent.Future
import scala.concurrent.duration._
import scala.util.control.NonFatal

object RegionIndexLoader {

  /**
    * The field in the `_meta` of the region index's mapping that lists the region types that are completely loaded,
    * with their number of regions. The index is only complete when all region types are in it.
    */
  val LOADED_TYPES_META_FIELD = "loadedRegionTypes"

  def apply(client: ElasticClient, indices: Indices)(
      implicit config: Config,
      system: ActorSystem,
      materializer: Materializer
  ) =
    new RegionIndexLoader(
      client,
      indices,
      new RegionSources(config.getConfig("regionSources")).sources
    )
}

/**
  * Loads the region types that the region index doesn't have yet. It's safe to run at any time, e.g. after a load that
  * was interrupted: a region's document id is made of its type & id, so loading it again replaces it.
  */
class RegionIndexLoader(
    client: ElasticClient,
    indices: Indices,
    regionSources: Seq[RegionSource]
)(
    implicit config: Config,
    system: ActorSystem,
    materializer: Materializer
) {
  import RegionIndexLoader._

  private case class Progress(
      rejected: Set[String],
      failed: Set[String] = Set.empty
  )

  private implicit val ec = system.dispatcher
  private val logger = system.log
  private val indexName = indices.getIndex(config, Indices.RegionsIndex)

  private val parallelism =
    config.getOptionalInt("regionLoader.fileProcessingParallelism").getOrElse(1)
  private val retryInitialDelay =
    config.getDuration("regionLoader.retryInitialDelay").toMillis.millis
  private val retryMaxDelay =
    config.getDuration("regionLoader.retryMaxDelay").toMillis.millis

  protected def createLoader(regionSource: RegionSource): RegionLoader =
    RegionLoader(List(regionSource))

  /**
    * Completes when all region types are loaded, except the ones with regions that OpenSearch doesn't accept.
    * Anything else that goes wrong is logged and tried again later.
    */
  def loadMissing(): Future[Unit] = loadMissing(0, Set.empty)

  /** The region types that aren't (completely) in the index */
  def missingRegionTypes(): Future[Seq[String]] =
    getLoadedTypes().map(
      loaded => regionSources.map(_.name).filterNot(loaded.contains)
    )

  private def loadMissing(retries: Int, rejected: Set[String]): Future[Unit] =
    getLoadedTypes()
      .flatMap { loaded =>
        val missing = regionSources.filterNot(
          source =>
            loaded.contains(source.name) || rejected.contains(source.name)
        )
        if (missing.nonEmpty) {
          logger.info(
            "Loading region types into index {}: {}",
            indexName,
            missing.map(_.name).mkString(", ")
          )
        }
        Source(missing.toList)
          .mapAsyncUnordered(parallelism)(
            source => load(source).map((source.name, _))
          )
          .runWith(Sink.foldAsync(Progress(rejected)) {
            case (progress, (regionType, result)) =>
              record(progress, regionType, result)
          })
      }
      .map(Some(_))
      .recover {
        case NonFatal(e) =>
          logger.error(e, "Failed to load regions into index {}", indexName)
          None
      }
      .flatMap {
        case Some(progress) if progress.failed.isEmpty =>
          if (progress.rejected.isEmpty) {
            logger.info("Region index {} is complete", indexName)
          } else {
            logger.error(
              "Region index {} is incomplete: some regions of {} were rejected. Correct the region files and restart the indexer. If their URLs stay the same and `regionLoading.cachePath` is a persistent folder, delete the cached files first.",
              indexName,
              progress.rejected.mkString(", ")
            )
          }
          Future.successful(())
        case progress =>
          val delay = getRetryDelay(retries)
          logger.error(
            "Region index {} is incomplete{}. Trying again in {} seconds.",
            indexName,
            progress
              .map(_.failed.mkString(": failed to load ", ", ", ""))
              .getOrElse(""),
            delay.toSeconds
          )
          after(delay, system.scheduler)(
            loadMissing(
              retries + 1,
              progress.map(_.rejected).getOrElse(rejected)
            )
          )
      }

  private def getRetryDelay(retries: Int): FiniteDuration =
    (retryInitialDelay * (1L << Math.min(retries, 20))).min(retryMaxDelay)

  private def load(regionSource: RegionSource): Future[RegionIndexResult] =
    IndexDefinition
      .setupRegions(client, createLoader(regionSource), indices)
      .recover {
        // already logged
        case NonFatal(_) => RegionIndexResult(failed = 1)
      }

  private def record(
      progress: Progress,
      regionType: String,
      result: RegionIndexResult
  ): Future[Progress] =
    if (result.failed > 0 || result.indexed + result.rejected == 0) {
      Future.successful(progress.copy(failed = progress.failed + regionType))
    } else if (result.rejected > 0) {
      Future.successful(
        progress.copy(rejected = progress.rejected + regionType)
      )
    } else {
      for {
        // A loaded region type should be searchable
        _ <- refresh()
        // Read it again, as another indexer may have loaded other types, e.g. the old Pod during an upgrade. If both
        // write at the same time, a type can still get lost. It's then only loaded once more after a restart.
        loaded <- getLoadedTypes()
        _ <- setLoadedTypes(loaded + (regionType -> result.indexed))
      } yield progress
    }

  private def refresh(): Future[Unit] =
    client.execute(refreshIndex(indexName)).map {
      case _: RequestSuccess[RefreshIndexResponse] => ()
      case failure: RequestFailure                 => throw failure.error.asException
    }

  private def getLoadedTypes(): Future[Map[String, Int]] =
    client.execute(getMapping(indexName)).map {
      case response: RequestSuccess[Seq[IndexMappings]] =>
        response.result.headOption
          .flatMap(_.meta.get(LOADED_TYPES_META_FIELD))
          .collect {
            case types: Map[_, _] =>
              types.collect {
                case (name: String, count: Number) => name -> count.intValue
              }
          }
          .getOrElse(Map.empty)
      case failure: RequestFailure => throw failure.error.asException
    }

  // This replaces the whole `_meta`
  private def setLoadedTypes(loaded: Map[String, Int]): Future[Unit] =
    client
      .execute(
        putMapping(indexName).meta(Map(LOADED_TYPES_META_FIELD -> loaded))
      )
      .map {
        case _: RequestSuccess[PutMappingResponse] => ()
        case failure: RequestFailure               => throw failure.error.asException
      }
}
