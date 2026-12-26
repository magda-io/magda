package au.csiro.data61.magda.search.elasticsearch

import akka.actor.ActorSystem
import akka.stream.Materializer
import akka.stream.scaladsl.Sink
import au.csiro.data61.magda.search.elasticsearch.ElasticSearchImplicits._
import au.csiro.data61.magda.spatial.RegionSource.generateRegionId
import au.csiro.data61.magda.spatial.{RegionLoader, RegionSource}
import au.csiro.data61.magda.spatial.GeometryUtils.createEnvelope
import au.csiro.data61.magda.util.MwundoJTSConversions._
import com.monsanto.labs.mwundo.GeoJson
import com.sksamuel.elastic4s.analysis._
import com.sksamuel.elastic4s.ElasticDsl._
import com.sksamuel.elastic4s.requests.bulk.BulkResponse
import com.sksamuel.elastic4s.{ElasticClient, RequestFailure, RequestSuccess}
import com.sksamuel.elastic4s.requests.indexes.CreateIndexRequest
import com.sksamuel.elastic4s.fields.{
  BooleanField,
  ElasticField,
  FaissEncoder,
  FaissEncoderName,
  FaissScalarQuantizationType,
  GeoShapeField,
  HnswParameters,
  KeywordField,
  KnnEngine,
  KnnVectorField,
  ObjectField,
  SpaceType,
  UnsignedLongField,
  VectorWorkloadMode,
  CompressionLevel
}
import com.typesafe.config.Config
import org.locationtech.jts.geom._
import org.locationtech.jts.simplify.TopologyPreservingSimplifier
import org.locationtech.spatial4j.context.jts.JtsSpatialContext
import spray.json._
import au.csiro.data61.magda.util.RichConfig._
import com.sksamuel.elastic4s.requests.searchPipeline.{
  CombinationTechnique,
  CombinationTechniqueType,
  NormalizationProcessor,
  NormalizationTechniqueType,
  PutSearchPipelineRequest,
  SearchPipeline
}

import java.time.OffsetDateTime
import scala.concurrent.Future

case class IndexDefinition(
    name: String,
    version: Int,
    indicesIndex: Indices.Index,
    definition: (Indices, Config) => CreateIndexRequest,
    create: Option[
      (ElasticClient, Indices, Config) => (
          Materializer,
          ActorSystem
      ) => Future[Any]
    ] = None,
    // Called when the indexer starts and the index already exists (`create` is only called for a new index)
    resume: Option[
      (ElasticClient, Indices, Config) => (
          Materializer,
          ActorSystem
      ) => Future[Any]
    ] = None
) {}

object IndexDefinition extends DefaultJsonProtocol {

  def magdaGeoShapeField(name: String) = {
    GeoShapeField(name)
  }

  def magdaTextField(name: String, extraFields: ElasticField*) = {
    val fields = extraFields ++ Seq(
      keywordField("keyword"),
      textField("quote").analyzer("quote")
    )

    textField(name).analyzer("english").fields(fields)
  }

  def magdaSynonymTextField(name: String, extraFields: ElasticField*) = {
    val fields = extraFields ++ Seq(
      keywordField("keyword"),
      textField("quote").analyzer("quote_partial_match")
    )

    textField(name)
      .analyzer("english_with_synonym")
      .searchAnalyzer("english_without_synonym_for_search")
      .fields(fields)
  }

  def magdaSynonymLongHtmlTextField(
      name: String,
      extraFields: ElasticField*
  ) = {
    val fields = extraFields ++ Seq(
      textField("quote").analyzer("quote_partial_match")
    )

    textField(name)
      .analyzer("english_with_synonym_strip_html")
      .searchAnalyzer("english_without_synonym_for_search")
      .fields(fields)
  }

  val magdaEdgeNgramFilter =
    EdgeNGramTokenFilter("magda_edge_ngram_filter", 1, 20)

  def magdaAutocompleteField(name: String, extraFields: ElasticField*) = {

    val fields = extraFields ++ Seq(
      keywordField("keyword"),
      textField("quote").analyzer("quote"),
      textField("autoComplete")
        .analyzer("magda_edge_ngram")
        .searchAnalyzer("standard")
    )

    textField(name).analyzer("english").fields(fields)
  }

  def magdaQueryContextVectorField(): KnnVectorField = {
    val mode = HybridSearchConfig.mode.map(VectorWorkloadMode.withName)
    val compressionLevel =
      HybridSearchConfig.compressionLevel.map(CompressionLevel.withName)

    val encoder: Option[FaissEncoder] =
      if (compressionLevel.isDefined) {
        None
      } else {
        Some(
          FaissEncoder(
            name =
              HybridSearchConfig.encoderName.flatMap(FaissEncoderName.withName),
            sqType = HybridSearchConfig.encoderType
              .flatMap(FaissScalarQuantizationType.withName),
            sqClip = HybridSearchConfig.encoderClip
          )
        )
      }

    val parameters = HnswParameters(
      // https://opensearch.org/docs/latest/search-plugins/vector-search/#engine-recommendations
      // the above engine recommendations is a bit outdated.
      // faiss also support efficient filter (Filter during search)
      // https://opensearch.org/docs/latest/search-plugins/knn/filter-search-knn/#using-a-faiss-efficient-filter
      engine = Some(KnnEngine.faiss),
      spaceType = HybridSearchConfig.spaceType.flatMap(SpaceType.withName),
      efConstruction = HybridSearchConfig.efConstruction,
      // efSearch only supported by faiss
      efSearch = HybridSearchConfig.efSearch,
      m = HybridSearchConfig.m,
      encoder = encoder
    )

    KnnVectorField(
      name = HybridSearchConfig.queryContextVectorFieldName,
      dimension = HybridSearchConfig.dimension,
      parameters = parameters,
      mode = mode,
      compressionLevel = compressionLevel
    )
  }

  def magdaQueryContextField() =
    KeywordField(
      name = HybridSearchConfig.queryContextFieldName,
      index = Some(false),
      docValues = Some(false),
      store = Some(true)
    )

  val magdaSynonymTokenFilter = SynonymTokenFilter(
    "synonym",
    Some("analysis/wn_s.pl"),
    Set.empty,
    None,
    Some("wordnet")
  )

  val englishPossessiveStemmerFilter = StemmerTokenFilter(
    "english_possessive_stemmer",
    "possessive_english"
  )

  val lightEnglishStemmerFilter = StemmerTokenFilter(
    "light_english_stemmer",
    "light_english"
  )

  val englishStopFilter = StopTokenFilter(
    "english_stop",
    Some(NamedStopTokenFilter.English)
  )

  /* Customised from new english analyzer as per:
   https://www.elastic.co/guide/en/elasticsearch/reference/current/analysis-lang-analyzer.html#english-analyzer
   In order to apply synonym filter
   */
  val englishWithSynonymAnalyzer = CustomAnalyzer(
    "english_with_synonym",
    tokenizer = "standard",
    tokenFilters = List(
      "lowercase",
      englishPossessiveStemmerFilter.name,
      lightEnglishStemmerFilter.name,
      //Es 6.x doesn't allow `stop` before Synonym
      //StopTokenFilter("english_stop", Some(NamedStopTokenFilter.English)),
      magdaSynonymTokenFilter.name,
      englishPossessiveStemmerFilter.name,
      englishStopFilter.name
    )
  )

  val englishWithSynonymStripHtmlAnalyzer = CustomAnalyzer(
    "english_with_synonym_strip_html",
    tokenizer = "standard",
    charFilters = List("html_strip"),
    tokenFilters = List(
      "lowercase",
      englishPossessiveStemmerFilter.name,
      lightEnglishStemmerFilter.name,
      //Es 6.x doesn't allow `stop` before Synonym
      //StopTokenFilter("english_stop", Some(NamedStopTokenFilter.English)),
      magdaSynonymTokenFilter.name,
      englishPossessiveStemmerFilter.name,
      englishStopFilter.name
    )
  )

  val englishWithoutSynonymForSearchAnalyzer = CustomAnalyzer(
    "english_without_synonym_for_search",
    tokenizer = "standard",
    tokenFilters = List(
      "lowercase",
      englishPossessiveStemmerFilter.name,
      lightEnglishStemmerFilter.name,
      englishStopFilter.name
    )
  )

  // this analyzer is created only for indexing purpose
  // do not use as search analyzer
  val magdaEdgeNgramAnalyzer = CustomAnalyzer(
    "magda_edge_ngram",
    tokenizer = "standard",
    tokenFilters = List(
      "lowercase",
      magdaEdgeNgramFilter.name
    )
  )

  def applyIndexConfig(
      config: Config,
      indexReq: CreateIndexRequest,
      processRefreshIntervalSetting: Boolean = false
  ) = {
    var req = indexReq.copy()
    if (processRefreshIntervalSetting) {
      config
        .getOptionalString("indexer.refreshInterval")
        .foreach(v => req = req.indexSetting("refresh_interval", v))
    }
    config
      .getOptionalString("elasticSearch.searchIdleAfter")
      .foreach(v => req = req.indexSetting("search.idle.after", v))
    req
  }

  val datasetsIndexVersion = 54

  val dataSets: IndexDefinition = new IndexDefinition(
    name = "datasets",
    version = datasetsIndexVersion,
    indicesIndex = Indices.DataSetsIndex,
    definition = (indices, config) => {
      val esInstanceSupport =
        config.getBoolean("elasticSearch.esInstanceSupport")

      val nestedDistributionFields
          : Seq[ElasticField] = (if (HybridSearchConfig.enabled)
                                   Seq(
                                     magdaQueryContextField(),
                                     magdaQueryContextVectorField()
                                   )
                                 else Nil) ++ Seq(
        keywordField("identifier"),
        magdaTextField("title"),
        magdaSynonymLongHtmlTextField("description"),
        magdaTextField(
          "format",
          textField("keyword_lowercase")
            .analyzer("quote")
            .fielddata(true)
        ),
        ObjectField(
          "accessControl",
          properties = List(
            keywordField("ownerId"),
            keywordField("orgUnitId"),
            booleanField("constraintExemption"),
            keywordField("preAuthorisedPermissionIds")
          )
        ),
        magdaTextField("mediaType"),
        magdaTextField("license"),
        magdaTextField("rights"),
        magdaTextField("accessURL"),
        magdaTextField("accessNotes"),
        magdaTextField("downloadURL"),
        keywordField("publishingState"),
        UnsignedLongField("byteSize"),
        BooleanField("useStorageApi"),
        keywordField("tenantId"),
        ObjectField(
          "source",
          properties = List(
            keywordField("id"),
            magdaTextField("name"),
            keywordField("url"),
            magdaTextField("originalName"),
            keywordField("originalUrl"),
            ObjectField(
              "extras",
              dynamic =
                if (esInstanceSupport) Some("runtime")
                else Some("true")
            )
          )
        )
      )

      val idxFields: Seq[ElasticField] = (if (HybridSearchConfig.enabled)
                                            Seq(
                                              magdaQueryContextField(),
                                              magdaQueryContextVectorField()
                                            )
                                          else Nil) ++ Seq(
        ObjectField(
          "accrualPeriodicity",
          properties = List(magdaTextField("text"))
        ),
        keywordField("accrualPeriodicityRecurrenceRule"),
        ObjectField(
          "temporal",
          properties = List(
            ObjectField(
              "start",
              properties = List(dateField("date"), textField("text"))
            ),
            ObjectField(
              "end",
              properties = List(dateField("date"), textField("text"))
            )
          )
        ),
        ObjectField(
          "publisher",
          properties = List(
            keywordField("identifier"),
            textField("acronym")
              .analyzer("keyword")
              .searchAnalyzer("uppercase"),
            magdaTextField("jurisdiction"),
            // --- the field used to merge org records by jurisdiction (see `Registry.scala`), lowercased:
            // --- if jurisdiction is not empty, its value is "<org name>:<jurisdiction>"
            // --- otherwise, its value is the org name (or the org record id when the org has no name)
            // --- the organisations search collapses on `publisher.aggKeywords.keyword`, so it must be mapped
            // --- even when no dataset has a publisher (otherwise the search fails).
            textField("aggKeywords").fields(
              keywordField("keyword").copy(ignoreAbove = Some(256))
            ),
            // --- legacy field name: not written by the indexer. Kept to avoid changing existing mappings.
            textField("aggregation_keywords").analyzer("keyword"),
            magdaTextField("description"),
            keywordField("imageUrl"),
            keywordField("phone"),
            keywordField("email"),
            magdaTextField("addrStreet", keywordField("keyword")),
            magdaTextField("addrSuburb", keywordField("keyword")),
            magdaTextField("addrState", keywordField("keyword")),
            keywordField("addrPostCode"),
            keywordField("addrCountry"),
            keywordField("website"),
            magdaTextField(
              "name",
              keywordField("keyword"),
              textField("keyword_lowercase")
                .analyzer("quote")
                .fielddata(true)
            )
          )
        ),
        nestedField("distributions").fields(
          nestedDistributionFields
        ),
        ObjectField(
          "spatial",
          properties = List(magdaGeoShapeField("geoJson"))
        ),
        magdaTextField("title"),
        magdaSynonymLongHtmlTextField("description"),
        magdaTextField("keywords"),
        magdaSynonymTextField("themes"),
        doubleField("quality"),
        booleanField("hasQuality"),
        keywordField("catalog"),
        ObjectField(
          "source",
          properties = List(
            keywordField("id"),
            magdaTextField("name"),
            keywordField("url"),
            magdaTextField("originalName"),
            keywordField("originalUrl"),
            ObjectField(
              "extras",
              dynamic =
                if (esInstanceSupport) Some("runtime")
                else Some("true")
            )
          )
        ),
        ObjectField(
          "provenance",
          properties = List(
            magdaTextField("mechanism"),
            magdaTextField("sourceSystem"),
            booleanField("isOpenData"),
            magdaTextField("affiliatedOrganisationIds")
          )
        ),
        ObjectField(
          "accessControl",
          properties = List(
            keywordField("ownerId"),
            keywordField("orgUnitId"),
            booleanField("constraintExemption"),
            keywordField("preAuthorisedPermissionIds")
          )
        ),
        keywordField("years"),
        /*
         * not sure whether is Elasticsearch or elastic4s
         * Any field without mapping will be created as Text type --- which will create no `fielddata` error for aggregation
         * */
        keywordField("identifier"),
        keywordField("tenantId"),
        ObjectField(
          "contactPoint",
          properties = List(keywordField("identifier"))
        ),
        dateField("indexed"),
        keywordField("publishingState"),
        ObjectField(
          "accessNotes",
          properties = List(
            magdaTextField("notes"),
            magdaAutocompleteField("location")
          )
        )
      )

      val createIdxReq =
        createIndex(indices.getIndex(config, Indices.DataSetsIndex))
          .shards(config.getInt("elasticSearch.shardCount"))
          .replicas(config.getInt("elasticSearch.replicaCount"))
          .indexSetting("knn", HybridSearchConfig.enabled)
          .mapping(
            properties(
              idxFields
            )
          )
          .analysis(
            new Analysis(
              tokenFilters = List(
                englishPossessiveStemmerFilter,
                lightEnglishStemmerFilter,
                magdaSynonymTokenFilter,
                englishPossessiveStemmerFilter,
                englishStopFilter,
                magdaEdgeNgramFilter
              ),
              analyzers = List(
                CustomAnalyzer(
                  "quote",
                  tokenizer = "keyword",
                  tokenFilters = List("lowercase")
                ),
                /*
                allow quoted query string match a portion of the field content rather than whole field
                the exact form of whole quoted query string still have to be matched exactly in field content
                 */
                CustomAnalyzer(
                  "quote_partial_match",
                  tokenizer = "standard",
                  tokenFilters = List("lowercase")
                ),
                CustomAnalyzer(
                  "uppercase",
                  tokenizer = "keyword",
                  tokenFilters = List("uppercase")
                ),
                englishWithSynonymAnalyzer,
                englishWithSynonymStripHtmlAnalyzer,
                englishWithoutSynonymForSearchAnalyzer,
                magdaEdgeNgramAnalyzer
              )
            )
          )
      applyIndexConfig(config, createIdxReq, true)
    },
    create = Some(
      (client, indices, config) =>
        (materializer, actorSystem) => {
          IndexUtils.ensureDatasetHybridSearchPipeline(
            recreateWhenExist = true
          )(actorSystem, client)
        }
    )
  )

  val magdaRegionSynonymTokenFilter = SynonymGraphTokenFilter(
    "search_region_synonym_graph_filter",
    Some("analysis/regionSynonyms.txt"),
    Set.empty,
    None
  )

  val REGION_LANGUAGE_FIELDS = Seq("regionName")

  val regions: IndexDefinition =
    new IndexDefinition(
      name = "regions",
      version = 28,
      indicesIndex = Indices.RegionsIndex,
      definition = (indices, config) => {
        val createIdxReq =
          createIndex(indices.getIndex(config, Indices.RegionsIndex))
            .shards(config.getInt("elasticSearch.shardCount"))
            .replicas(config.getInt("elasticSearch.replicaCount"))
            .mapping(
              properties(
                keywordField("regionType"),
                keywordField("regionId"),
                magdaTextField("regionName"),
                magdaTextField("regionShortName"),
                keywordField("lv1Id"),
                keywordField("lv2Id"),
                keywordField("lv3Id"),
                keywordField("lv4Id"),
                keywordField("lv5Id"),
                textField("regionSearchId")
                  .analyzer("regionSearchIdIndex")
                  .searchAnalyzer("regionSearchIdInput"),
                magdaGeoShapeField("boundingBox"),
                magdaGeoShapeField("geometry"),
                intField("order"),
                dateField("indexed")
              )
            )
            .analysis(
              new Analysis(
                tokenFilters = List(
                  magdaRegionSynonymTokenFilter
                ),
                analyzers = List(
                  CustomAnalyzer(
                    "quote",
                    tokenizer = "keyword",
                    tokenFilters = List("lowercase")
                  ),
                  CustomAnalyzer(
                    "regionSearchIdInput",
                    tokenizer = "whitespace",
                    tokenFilters = List(
                      "lowercase",
                      magdaRegionSynonymTokenFilter.name
                    )
                  ),
                  CustomAnalyzer(
                    "regionSearchIdIndex",
                    tokenizer = "keyword",
                    tokenFilters = List(
                      "lowercase"
                    )
                  )
                )
              )
            )
        applyIndexConfig(config, createIdxReq)
      },
      create = Some(loadMissingRegions),
      // the load may have failed or been interrupted
      resume = Some(loadMissingRegions)
    )

  private def loadMissingRegions(
      client: ElasticClient,
      indices: Indices,
      config: Config
  ): (Materializer, ActorSystem) => Future[Any] =
    (materializer, actorSystem) => {
      RegionIndexLoader(client, indices)(config, actorSystem, materializer)
        .loadMissing()
      // do not return the future of the region load, so that it won't block the indexer from processing requests
      Future.successful(Unit)
    }

  val publishers: IndexDefinition =
    new IndexDefinition(
      name = "publishers",
      version = 8,
      indicesIndex = Indices.PublishersIndex,
      definition = (indices, config) => {
        val createIdxReq =
          createIndex(indices.getIndex(config, Indices.PublishersIndex))
            .shards(config.getInt("elasticSearch.shardCount"))
            .replicas(config.getInt("elasticSearch.replicaCount"))
            .mapping(
              properties(
                keywordField("identifier"),
                textField("acronym")
                  .analyzer("keyword")
                  .searchAnalyzer("uppercase"),
                magdaTextField("jurisdiction"),
                textField("aggregation_keywords").analyzer("keyword"),
                magdaTextField("value"),
                magdaTextField("description"),
                keywordField("imageUrl"),
                keywordField("phone"),
                keywordField("email"),
                magdaTextField("addrStreet", keywordField("keyword")),
                magdaTextField("addrSuburb", keywordField("keyword")),
                magdaTextField("addrState", keywordField("keyword")),
                keywordField("addrPostCode"),
                keywordField("addrCountry"),
                keywordField("website"),
                dateField("indexed")
              )
            )
            .analysis(
              new Analysis(
                analyzers = List(
                  CustomAnalyzer(
                    "quote",
                    tokenizer = "keyword",
                    tokenFilters = List(
                      "lowercase"
                    )
                  ),
                  CustomAnalyzer(
                    "uppercase",
                    tokenizer = "keyword",
                    tokenFilters = List(
                      "uppercase"
                    )
                  )
                )
              )
            )
        applyIndexConfig(config, createIdxReq)
      }
    )

  val formats: IndexDefinition =
    new IndexDefinition(
      name = "formats",
      version = 3,
      indicesIndex = Indices.FormatsIndex,
      definition = (indices, config) => {
        val createIdxReq =
          createIndex(indices.getIndex(config, Indices.FormatsIndex))
            .shards(config.getInt("elasticSearch.shardCount"))
            .replicas(config.getInt("elasticSearch.replicaCount"))
            .mapping(
              properties(
                magdaTextField("value"),
                dateField("indexed")
              )
            )
            .analysis(
              new Analysis(
                analyzers = List(
                  CustomAnalyzer(
                    "quote",
                    tokenizer = "keyword",
                    tokenFilters = List(
                      "lowercase"
                    )
                  )
                )
              )
            )
        applyIndexConfig(config, createIdxReq)
      }
    )

  val indices = Seq(dataSets, regions, publishers, formats)

  implicit val geometryFactory =
    JtsSpatialContext.GEO.getShapeFactory.getGeometryFactory

  def getRegionSourceConfigValue(
      regionSource: RegionSource,
      fieldName: String
  ): Option[String] = {
    val field = regionSource.getClass.getDeclaredField(fieldName)
    field.setAccessible(true)
    field.get(regionSource).asInstanceOf[Option[String]]
  }

  def getOptionalIdFieldValue(
      idLevel: Int,
      jsonRegion: JsObject,
      regionSource: RegionSource
  ): JsValue = {
    getRegionSourceConfigValue(regionSource, s"""lv${idLevel}Id""") match {
      case Some(idValue: String) => JsString(idValue)
      case None =>
        getRegionSourceConfigValue(regionSource, s"""lv${idLevel}IdField""") match {
          case None => JsNull
          case Some(idFieldConfig: String) =>
            val properties = jsonRegion.fields("properties").asJsObject
            properties.getFields(idFieldConfig).headOption match {
              case Some(id: JsString) => id
              case _                  => JsNull
            }
        }
    }
  }

  /**
    * Indexes all regions of the loader. A region that OpenSearch doesn't accept is logged & counted in the result
    * and doesn't stop the others. The future only fails if the regions can't be read or OpenSearch can't be reached.
    */
  def setupRegions(
      client: ElasticClient,
      loader: RegionLoader,
      indices: Indices
  )(
      implicit
      config: Config,
      materializer: Materializer,
      system: ActorSystem
  ): Future[RegionIndexResult] = {
    implicit val ec = system.dispatcher
    val logger = system.log
    loader.setupRegions
      .map {
        case (regionSource, jsonRegion) =>
          val properties = jsonRegion.fields("properties").asJsObject
          val id = properties.fields(regionSource.idProperty) match {
            case JsString(s) => s
            case JsNumber(n) => n.toString()
            case _ =>
              throw new Exception(
                "Invalid id property value type found for region file: " + regionSource.name
              )
          }
          val name = if (regionSource.includeIdInName) {
            JsString(
              properties
                .fields(regionSource.nameProperty)
                .convertTo[String] + " - " + id
            )
          } else {
            properties.fields(regionSource.nameProperty)
          }
          val shortName = regionSource.shortNameProperty.map(
            shortNameProp => properties.fields(shortNameProp).convertTo[String]
          )

          // --- allow simplifyToleranceRatio to be specified per file or per region
          val simplifyToleranceRatio: Double = properties
            .getFields("simplifyToleranceRatio")
            .headOption
            .map(_.convertTo[Double])
            .getOrElse(regionSource.simplifyToleranceRatio)

          // --- allow requireSimplify to be specified per file or per region
          val requireSimplify: Boolean = properties
            .getFields("requireSimplify")
            .headOption
            .map(_.convertTo[Boolean])
            .getOrElse(regionSource.requireSimplify)

          val geometryOpt = jsonRegion.fields("geometry") match {
            case (jsGeometry: JsObject) =>
              val geometry = jsGeometry.convertTo[GeoJson.Geometry]

              if (!requireSimplify) {
                logger.info(
                  "Skipped simplifying GeoData {}/{}/{}",
                  regionSource.idProperty,
                  id,
                  name
                )
                Some(geometry)
              } else {

                val jtsGeo =
                  GeometryConverter.toJTSGeo(geometry, geometryFactory)

                val shortestSide = {
                  val env = jtsGeo.getEnvelopeInternal
                  Math.min(env.getWidth, env.getHeight)
                }
                val simplified =
                  TopologyPreservingSimplifier.simplify(
                    jtsGeo,
                    shortestSide * simplifyToleranceRatio
                  )

                def removeInvalidHoles(polygon: Polygon): Polygon = {
                  val holes = for { i <- 0 to polygon.getNumInteriorRing - 1 } yield
                    polygon.getInteriorRingN(i).asInstanceOf[LinearRing]
                  val filteredHoles = holes.filter(_.within(simplified))
                  new Polygon(
                    polygon.getExteriorRing.asInstanceOf[LinearRing],
                    filteredHoles.toArray,
                    geometryFactory
                  )
                }

                // Remove holes that intersect the edge of the shape - TODO: Can we do something clever like use an intersection to trim the hole?
                val simplifiedFixed: Geometry =
                  simplified.getGeometryType match {
                    case "Polygon" =>
                      val x = simplified.asInstanceOf[Polygon]
                      removeInvalidHoles(x)
                    case "MultiPolygon" =>
                      val x = simplified.asInstanceOf[MultiPolygon]
                      val geometries = for { i <- 0 to x.getNumGeometries - 1 } yield
                        removeInvalidHoles(
                          x.getGeometryN(i).asInstanceOf[Polygon]
                        )
                      new MultiPolygon(geometries.toArray, geometryFactory)
                    case _ => simplified
                  }

                Some(GeometryConverter.fromJTSGeo(simplifiedFixed))
              }
            case _ => None
          }

          val uniqueRegionId = generateRegionId(regionSource.name, id)

          geometryOpt.map(
            geometry =>
              indexInto(
                indices.getIndex(config, Indices.RegionsIndex)
              ).id(uniqueRegionId)
                .source(
                  JsObject(
                    "regionType" -> JsString(regionSource.name),
                    "regionId" -> JsString(id),
                    "regionName" -> name,
                    "regionShortName" -> shortName
                      .map(JsString(_))
                      .getOrElse(JsNull),
                    "regionSearchId" -> JsString(uniqueRegionId),
                    "boundingBox" -> createEnvelope(geometry).toJson(
                      EsBoundingBoxFormat
                    ),
                    "geometry" -> geometry.toJson,
                    "order" -> JsNumber(regionSource.order),
                    "lv1Id" -> getOptionalIdFieldValue(
                      1,
                      jsonRegion,
                      regionSource
                    ),
                    "lv2Id" -> getOptionalIdFieldValue(
                      2,
                      jsonRegion,
                      regionSource
                    ),
                    "lv3Id" -> getOptionalIdFieldValue(
                      3,
                      jsonRegion,
                      regionSource
                    ),
                    "lv4Id" -> getOptionalIdFieldValue(
                      4,
                      jsonRegion,
                      regionSource
                    ),
                    "lv5Id" -> getOptionalIdFieldValue(
                      5,
                      jsonRegion,
                      regionSource
                    ),
                    "indexed" -> JsString(OffsetDateTime.now.toString)
                  ).toJson
                )
          )

      }
      .filter(_.isDefined)
      .map(_.get)
      // Limit to max 2000 region to bulk index
      // ES recommended 1000 ~ 5000 actions in one bulk request and previous buffer could lead to over 6K actions in one request
      .batch(1000, Seq(_))(_ :+ _)
      // This ensures that only one indexing request is executed at a time - while the index request is in flight, the entire stream backpressures
      // right up to reading from the file, so that new bytes will only be read from the file, parsed, turned into IndexDefinitions etc if ES is
      // available to index them right away
      .mapAsync(1) { values =>
        logger.info("Indexing {} regions", values.length)
        client.execute(bulk(values))
      }
      .map {
        case failure: RequestFailure =>
          logger.error("Failed to index regions: {}", failure.error)
          RegionIndexResult(failed = 1)
        case response: RequestSuccess[BulkResponse] =>
          logger.debug(
            "Took {} milliseconds to execute request.",
            response.result.took
          )
          val failures = response.result.failures
          failures
            .take(10)
            .foreach(
              item =>
                logger.error(
                  "Failed to index region {}: {}",
                  item.id,
                  item.error.map(_.reason).getOrElse(item.status.toString)
                )
            )
          // Only a document that can't be parsed, e.g. because of an invalid geometry, will certainly fail again.
          // The status isn't enough to tell: it's 403 for a write block and 400 for a closed index.
          val (rejected, failed) = failures.partition(
            _.error.exists(_.`type` == "mapper_parsing_exception")
          )
          RegionIndexResult(
            indexed = response.result.successes.size,
            rejected = rejected.size,
            failed = failed.size
          )
      }
      .recover {
        case e: Throwable =>
          logger.error(e, "Encountered error while indexing regions")
          throw e
      }
      .runFold(RegionIndexResult())(_ + _)
      .map { result =>
        logger.info(
          "Indexed {} regions, {} rejected, {} failed",
          result.indexed,
          result.rejected,
          result.failed
        )
        result
      }
  }
}

/**
  * @param indexed number of regions in the index
  * @param rejected number of regions that OpenSearch doesn't accept. Trying again won't help.
  * @param failed number of failures that may not happen again, e.g. OpenSearch was too busy
  */
case class RegionIndexResult(
    indexed: Int = 0,
    rejected: Int = 0,
    failed: Int = 0
) {

  def +(other: RegionIndexResult): RegionIndexResult =
    RegionIndexResult(
      indexed + other.indexed,
      rejected + other.rejected,
      failed + other.failed
    )
}
