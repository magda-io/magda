package au.csiro.data61.magda.spatial

import java.net.URL
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.ConcurrentLinkedQueue

import akka.actor.ActorSystem
import akka.http.scaladsl.Http
import akka.http.scaladsl.model._
import akka.stream.ActorMaterializer
import akka.stream.scaladsl.Source
import akka.testkit.TestKit
import au.csiro.data61.magda.client.{
  AuthApiClient,
  EmbeddingApiClient,
  RegistryExternalInterface
}
import au.csiro.data61.magda.indexer.IndexerApi
import au.csiro.data61.magda.indexer.crawler.RegistryCrawler
import au.csiro.data61.magda.indexer.search.elasticsearch.ElasticSearchIndexer
import au.csiro.data61.magda.search.elasticsearch.{
  DefaultClientProvider,
  IndexDefinition,
  Indices,
  RegionIndexLoader
}
import au.csiro.data61.magda.test.util.TestActorSystem
import com.sksamuel.elastic4s.ElasticDsl._
import com.sksamuel.elastic4s.Indexes
import com.typesafe.config.{Config, ConfigFactory}
import org.scalatest.concurrent.Eventually
import org.scalatest.time.{Millis, Seconds, Span}
import org.scalatest.{BeforeAndAfterAll, FunSpec, Matchers}
import spray.json._

import scala.collection.JavaConverters._
import scala.concurrent.duration._
import scala.concurrent.{Await, Awaitable, ExecutionContext, Promise}

/**
  * Runs against a real OpenSearch
  */
class RegionIndexLoaderSpec
    extends FunSpec
    with Matchers
    with Eventually
    with BeforeAndAfterAll {

  implicit val config: Config = ConfigFactory
    .parseString("""
      regionLoader.retryInitialDelay = 200 milliseconds
      regionLoader.retryMaxDelay = 400 milliseconds
    """)
    .withFallback(TestActorSystem.config)
  implicit val system: ActorSystem =
    ActorSystem("RegionIndexLoaderSpec", config)
  implicit val materializer: ActorMaterializer = ActorMaterializer()
  implicit override val patienceConfig: PatienceConfig =
    PatienceConfig(Span(30, Seconds), Span(100, Millis))

  private implicit val ec: ExecutionContext = system.dispatcher
  private val clientProvider = new DefaultClientProvider
  private val client = await(clientProvider.getClient())

  override def afterAll(): Unit = TestKit.shutdownActorSystem(system)

  private def await[T](future: Awaitable[T]): T =
    Await.result(future, 60.seconds)

  /** Every test has its own indices */
  private class TestIndices extends Indices {
    val prefix = s"region-index-loader-spec-${UUID.randomUUID()}"
    override def getIndex(config: Config, index: Indices.Index): String =
      s"$prefix-${index.name}"
    lazy val regions: String = getIndex(config, Indices.RegionsIndex)

    // Without automatic refreshes, a test only finds the regions that the loader made searchable
    def createRegions(): Unit =
      await(
        client.execute(
          IndexDefinition.regions
            .definition(this, config)
            .indexSetting("refresh_interval", "-1")
        )
      ).isSuccess shouldBe true

    def regionIds(): Set[String] =
      await(client.execute(search(regions).size(100))).result.hits.hits
        .map(_.id)
        .toSet
  }

  private def withIndices(test: TestIndices => Unit): Unit = {
    val indices = new TestIndices
    try test(indices)
    finally await(client.execute(deleteIndex(s"${indices.prefix}-*")))
  }

  private def region(id: String, latitude: Double = -30): JsObject =
    s"""{
       "type": "Feature",
       "properties": {"id": "$id", "name": "Region $id"},
       "geometry": {
         "type": "Polygon",
         "coordinates": [[[150, $latitude], [151, $latitude], [151, ${latitude + 1}], [150, ${latitude + 1}], [150, $latitude]]]
       }
     }""".parseJson.asJsObject

  private def source(name: String) =
    RegionSource(
      name = name,
      url = new URL(s"http://localhost/$name"),
      idProperty = "id",
      nameProperty = "name",
      shortNameProperty = None,
      includeIdInName = false,
      disabled = false,
      order = 1,
      requireSimplify = false
    )

  private type Regions = Source[JsObject, _]

  /** @param load the regions of a type. Called each time the type is loaded. */
  private class TestLoader(indices: Indices, types: String*)(
      load: String => Regions
  ) extends RegionIndexLoader(client, indices, types.map(source)) {
    val loads = new ConcurrentLinkedQueue[String]()

    override def createLoader(regionSource: RegionSource): RegionLoader =
      new RegionLoader {

        def setupRegions(): Source[(RegionSource, JsObject), _] = {
          loads.add(regionSource.name)
          load(regionSource.name).map((regionSource, _))
        }
      }
    def loadedTypes: List[String] = loads.asScala.toList
  }

  private def two(regionType: String): Regions =
    Source(List(region("1"), region("2")))

  it("should load all region types once") {
    withIndices { indices =>
      indices.createRegions()
      val first = new TestLoader(indices, "A", "B")(two)
      await(first.missingRegionTypes()) shouldBe Seq("A", "B")

      await(first.loadMissing())

      indices.regionIds() shouldBe Set("a/1", "a/2", "b/1", "b/2")
      await(first.missingRegionTypes()) shouldBe Seq()

      val afterRestart = new TestLoader(indices, "A", "B")(two)
      await(afterRestart.loadMissing())
      afterRestart.loadedTypes shouldBe List()
    }
  }

  it("should finish an interrupted load after a restart") {
    withIndices { indices =>
      indices.createRegions()
      // never gets past the first region of B
      val interrupted = new TestLoader(indices, "A", "B", "C")({
        case "B"   => Source.single(region("1")).concat(Source.maybe[JsObject])
        case other => two(other)
      })
      interrupted.loadMissing()
      eventually {
        interrupted.loadedTypes shouldBe List("A", "B")
        await(interrupted.missingRegionTypes()) shouldBe Seq("B", "C")
      }

      val afterRestart = new TestLoader(indices, "A", "B", "C")(two)
      await(afterRestart.loadMissing())

      afterRestart.loadedTypes shouldBe List("B", "C")
      await(afterRestart.missingRegionTypes()) shouldBe Seq()
      indices.regionIds() shouldBe Set("a/1", "a/2", "b/1", "b/2", "c/1", "c/2")
    }
  }

  it(
    "should load the other region types when one fails, and try that one again"
  ) {
    withIndices { indices =>
      indices.createRegions()
      @volatile var available = false
      val loader = new TestLoader(indices, "A", "B")({
        case "A" if !available =>
          Source.single(region("1")).concat(Source.failed(new Exception("404")))
        case other => two(other)
      })
      val done = loader.loadMissing()
      eventually {
        await(loader.missingRegionTypes()) shouldBe Seq("A")
        loader.loadedTypes.count(_ == "A") should be >= 3
      }
      done.isCompleted shouldBe false

      available = true
      await(done)

      await(loader.missingRegionTypes()) shouldBe Seq()
      loader.loadedTypes.count(_ == "B") shouldBe 1
      indices.regionIds() shouldBe Set("a/1", "a/2", "b/1", "b/2")
    }
  }

  it("should not mark a region type without regions as loaded") {
    withIndices { indices =>
      indices.createRegions()
      @volatile var empty = true
      val loader =
        new TestLoader(indices, "A")(t => if (empty) Source.empty else two(t))
      val done = loader.loadMissing()
      eventually(loader.loadedTypes.size should be >= 2)
      await(loader.missingRegionTypes()) shouldBe Seq("A")

      empty = false
      await(done)
      await(loader.missingRegionTypes()) shouldBe Seq()
    }
  }

  it(
    "should index the other regions when OpenSearch rejects one, and not try again until a restart"
  ) {
    withIndices { indices =>
      indices.createRegions()
      def load(regionType: String): Regions =
        if (regionType == "A") {
          Source(List(region("1"), region("bad", latitude = 200), region("2")))
        } else two(regionType)
      val loader = new TestLoader(indices, "A", "B")(load)
      await(loader.loadMissing())

      loader.loadedTypes shouldBe List("A", "B")
      await(loader.missingRegionTypes()) shouldBe Seq("A")
      indices.regionIds() shouldBe Set("a/1", "a/2", "b/1", "b/2")

      val afterRestart = new TestLoader(indices, "A", "B")(two)
      await(afterRestart.loadMissing())
      afterRestart.loadedTypes shouldBe List("A")
      await(afterRestart.missingRegionTypes()) shouldBe Seq()
    }
  }

  it("should try again when OpenSearch blocks writing to the index") {
    withIndices { indices =>
      indices.createRegions()
      def blockWrites(block: Boolean) =
        await(
          client.execute(
            updateSettings(
              Indexes(indices.regions),
              Map("index.blocks.write" -> block.toString)
            )
          )
        ).isSuccess shouldBe true
      blockWrites(true)
      val loader = new TestLoader(indices, "A")(two)
      val done = loader.loadMissing()
      eventually(loader.loadedTypes.size should be >= 3)
      done.isCompleted shouldBe false
      await(loader.missingRegionTypes()) shouldBe Seq("A")

      blockWrites(false)
      await(done)
      await(loader.missingRegionTypes()) shouldBe Seq()
      indices.regionIds() shouldBe Set("a/1", "a/2")
    }
  }

  it("should keep what another loader has recorded in the meantime") {
    withIndices { indices =>
      indices.createRegions()
      val gate = Promise[JsObject]()
      val slow =
        new TestLoader(indices, "A")(_ => Source.fromFuture(gate.future))
      val slowDone = slow.loadMissing()
      eventually(slow.loadedTypes shouldBe List("A"))
      await(new TestLoader(indices, "B")(two).loadMissing())

      gate.success(region("1"))
      await(slowDone)

      await(new TestLoader(indices, "A", "B")(two).missingRegionTypes()) shouldBe Seq()
    }
  }

  it("should keep trying while the index isn't there") {
    withIndices { indices =>
      val loader = new TestLoader(indices, "A")(two)
      val done = loader.loadMissing()
      Thread.sleep(1000)
      done.isCompleted shouldBe false
      loader.loadedTypes shouldBe List()

      indices.createRegions()
      await(done)
      indices.regionIds() shouldBe Set("a/1", "a/2")
    }
  }

  it("should be run by the indexer when the region index already exists") {
    val registryInterface = new RegistryExternalInterface()
    val requests = new ConcurrentLinkedQueue[String]()
    val server = await(
      Http().newServerAt("localhost", 0).bindSync { request =>
        requests.add(request.uri.path.toString)
        HttpResponse(
          entity = region("1").compactPrint + "\n" + region("2").compactPrint
        )
      }
    )
    val url = s"http://localhost:${server.localAddress.getPort}"
    val indexerConfig = ConfigFactory
      .parseString(s"""
        regionSources = {
          A = { url = "$url/A", idField = "id", nameField = "name", order = 1 }
          B = { url = "$url/B", idField = "id", nameField = "name", order = 2 }
        }
        regionLoading.cachePath = "${Files.createTempDirectory("regions")}"
      """)
      .withFallback(config.withoutPath("regionSources"))

    withIndices { indices =>
      // what a stopped indexer leaves: an index without regions
      indices.createRegions()
      def startIndexer() = {
        val indexer = new ElasticSearchIndexer(
          clientProvider,
          indices,
          new EmbeddingApiClient()(
            indexerConfig,
            system,
            system.dispatcher,
            materializer
          )
        )(indexerConfig, system, materializer)
        await(indexer.ready)
        eventually(await(indexer.missingRegionTypes()) shouldBe Seq())
        indexer
      }

      startIndexer()
      indices.regionIds() shouldBe Set("a/1", "a/2", "b/1", "b/2")
      requests.asScala.toSet shouldBe Set("/A", "/B")

      val document = await(client.execute(get(indices.regions, "a/1")))
      val indexer = startIndexer()
      Thread.sleep(2000)
      await(client.execute(get(indices.regions, "a/1"))).result.version shouldBe document.result.version

      val api = await(
        Http()
          .newServerAt("localhost", 0)
          .bind(
            new IndexerApi(
              new RegistryCrawler(registryInterface, indexer),
              indexer,
              new AuthApiClient(),
              registryInterface
            ).routes
          )
      )
      def status(): JsValue = {
        val uri =
          s"http://localhost:${api.localAddress.getPort}/v0/status/ready"
        val response =
          await(Http().singleRequest(HttpRequest(uri = uri)))
        response.status shouldBe StatusCodes.OK
        await(response.entity.toStrict(10.seconds)).data.utf8String.parseJson
      }
      status() shouldBe """{"ready": true, "missingRegionTypes": []}""".parseJson

      // unknown is not the same as complete
      await(client.execute(deleteIndex(indices.regions)))
      status() shouldBe """{"ready": true, "missingRegionTypes": null}""".parseJson
      await(api.unbind())
    }
    await(server.unbind())
  }
}
