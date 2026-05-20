<template>
  <div class="sanqu-wrap" ref="wrapRef">
    <div class="center" :style="{ paddingBottom: chatCollapsed ? '36px' : '380px' }">
      <div ref="mapRef" class="map"></div>
      <div class="basemap-switch">
        <el-radio-group v-model="basemap" size="small" @change="switchBasemap">
          <el-radio-button value="street">街道</el-radio-button>
          <el-radio-button value="satellite">卫星</el-radio-button>
          <el-radio-button value="topo">简图</el-radio-button>
        </el-radio-group>
        <el-button size="small" text type="info" @click="resetPanelPositions" title="重置面板位置" style="margin-left: 8px">重置面板</el-button>
      </div>
    </div>

    <div class="panel upload-panel" :class="{ expanded: uploadExpanded, dragging: draggingPanel === 'upload' }"
         :style="{ left: panelPositions.upload.left + 'px', top: panelPositions.upload.top + 'px' }">
      <div class="panel-header drag-handle" @mousedown="(e) => startDrag(e, 'upload')" @click="uploadExpanded = !uploadExpanded">
        <template v-if="!uploadExpanded"><span class="panel-title">数据上传</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">数据上传</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="uploadExpanded" class="panel-body">
        <p class="section-desc">选择对应分类上传 SHP 数据（需同时上传 .shp .shx .dbf .prj）</p>
        <div v-for="cat in categories" :key="cat.key" class="category-card">
          <div class="cat-header">
            <span class="cat-dot" :style="{ background: cat.color }"></span>
            <span class="cat-name">{{ cat.label }}</span>
            <span v-if="categoryCounters[cat.key]" class="cat-counter">已上传 {{ categoryCounters[cat.key] }} 个</span>
          </div>
          <el-button size="small" class="upload-btn" :disabled="uploadingCat === cat.key" :loading="uploadingCat === cat.key">
            <input
              type="file"
              accept=".shp,.shx,.dbf,.prj,.sbn,.sbx,.xml,.cpg"
              multiple
              class="file-input-overlay"
              @change="(e: Event) => handleCategoryUpload(e, cat.key)"
            />
            选择文件
          </el-button>
          <div v-if="categoryFiles[cat.key]?.length" class="cat-files">
            <div v-for="(f, i) in categoryFiles[cat.key]" :key="i" class="cat-file-row">
              <span class="cat-file-name">{{ f.shpName }}</span>
              <span class="cat-file-count">{{ f.fileCount }} 文件</span>
            </div>
          </div>
        </div>
        <template v-if="totalUploadedCount > 0">
          <el-button size="small" type="danger" style="width:100%;margin-top:8px" @click="clearAllUploads" :disabled="isUploading">
            清除所有上传 ({{ totalUploadedCount }})
          </el-button>
        </template>
        <template v-else>
          <p class="upload-note">在下方聊天栏描述需求，AI 将引导您完成分析</p>
        </template>
      </div>
    </div>

    <div class="panel layers-panel" :class="{ expanded: layersExpanded, dragging: draggingPanel === 'layers' }"
         :style="{ left: panelPositions.layers.left + 'px', top: panelPositions.layers.top + 'px' }">
      <div class="panel-header drag-handle" @mousedown="(e) => startDrag(e, 'layers')" @click="layersExpanded = !layersExpanded">
        <template v-if="!layersExpanded"><span class="panel-title">图层管理</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">图层管理</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="layersExpanded" class="panel-body">
        <div v-if="layers.length === 0" class="empty-hint">暂无图层，请先上传数据</div>
        <div v-for="layer in layers" :key="layer.id" class="layer-item">
          <el-switch v-model="layer.visible" size="small" @change="toggleLayer(layer)" />
          <span class="layer-dot" :style="{ color: layer.color }">●</span>
          <div class="layer-info">
            <span class="layer-name">{{ layer.name }}</span>
            <span class="layer-count">{{ layer.featureCount }} 要素</span>
          </div>
          <el-button size="small" type="primary" text title="定位到图层" @click="zoomToLayer(layer)">&#x1F50D;</el-button>
          <el-button size="small" type="danger" text @click="removeLayer(layer)">&#x2715;</el-button>
        </div>
      </div>
    </div>

    <div class="panel export-panel" :class="{ expanded: exportPanelExpanded, dragging: draggingPanel === 'export' }"
         :style="{ left: panelPositions.export.left + 'px', top: panelPositions.export.top + 'px' }">
      <div class="panel-header drag-handle" @mousedown="(e) => startDrag(e, 'export')" @click="exportPanelExpanded = !exportPanelExpanded">
        <template v-if="!exportPanelExpanded"><span class="panel-title">导出历史</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">导出历史</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="exportPanelExpanded" class="panel-body">
        <el-button size="small" text type="info" style="margin-bottom:4px" @click="fetchExportHistory">刷新列表</el-button>
        <div v-if="exportHistory.length === 0" class="empty-hint">暂无导出记录</div>
        <template v-else>
          <div v-for="item in exportHistory" :key="item.date + item.report_name" class="export-history-item">
            <div class="export-history-header" @click="expandedExport === `${item.date}/${item.report_name}` ? expandedExport = '' : expandedExport = `${item.date}/${item.report_name}`">
              <div class="export-history-info">
                <div class="export-history-date">{{ item.date }}</div>
                <div class="export-history-name">{{ item.report_name }}</div>
                <div class="export-history-files">{{ item.file_count }} 个文件</div>
              </div>
              <span class="export-history-arrow">{{ expandedExport === `${item.date}/${item.report_name}` ? '▲' : '▼' }}</span>
            </div>
            <div v-if="expandedExport === `${item.date}/${item.report_name}`" class="export-history-detail">
              <div v-for="f in item.files" :key="f.name" class="export-file-row">
                <span class="export-file-name">{{ f.name }}</span>
                <span class="export-file-size">{{ formatSize(f.size) }}</span>
                <el-button size="small" text type="primary" @click="downloadExportFile(item.date, item.report_name, f.name)">下载</el-button>
              </div>
              <el-button size="small" type="primary" plain style="width:100%;margin-top:6px" @click="downloadExportZip(item.date, item.report_name)">
                打包下载 ZIP
              </el-button>
            </div>
          </div>
        </template>
      </div>
    </div>

    <div class="panel results-panel" :class="{ expanded: resultsExpanded, dragging: draggingPanel === 'results' }"
         :style="{ left: panelPositions.results.left + 'px', top: panelPositions.results.top + 'px' }">
      <div class="panel-header drag-handle" @mousedown="(e) => startDrag(e, 'results')" @click="resultsExpanded = !resultsExpanded">
        <template v-if="!resultsExpanded"><span class="panel-title">分析结果</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">分析结果</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="resultsExpanded" class="panel-body">
        <el-button size="small" text type="warning" style="margin-bottom:4px" @click="refreshResults">刷新列表</el-button>
        <div v-if="availableBatches.length === 0" class="empty-hint">暂无分析结果，AI 执行分析后会自动出现</div>
        <template v-else>
          <div v-for="batch in availableBatches" :key="batch.batch_id" class="batch-group">
            <div class="batch-header">
              <span class="batch-icon">|</span>
              <span class="batch-label">{{ batch.label }}</span>
              <span class="batch-count">{{ batch.files.length }} 个文件</span>
            </div>
            <div v-for="file in batch.files" :key="file.filename" class="result-item-wrap">
              <div class="result-item">
                <span class="layer-dot" style="color: #ff8c00">●</span>
                <div class="layer-info" style="cursor:pointer" @click="zoomToResult(file.filename)">
                  <span class="layer-name" :title="file.filename">{{ file.filename }}</span>
                  <span class="layer-count">{{ formatSize(file.size) }}</span>
                </div>
                <el-button size="small" text type="success" @click="toggleAreaStats(file.filename)" title="面积统计">{{ expandedStats === file.filename ? '收起' : '查看' }}</el-button>
                <span v-if="resultLoading.has(file.filename)" class="result-loading">加载中...</span>
                <el-checkbox
                  v-else
                  :model-value="file.visible"
                  size="small"
                  @change="(val: boolean) => toggleResultFile(file, val)"
                />
                <el-button class="download-btn-small" size="small" text type="info" title="下载SHP" @click="downloadResult(file.filename, 'shp')">SHP</el-button>
                <el-button class="download-btn-small" size="small" text type="info" title="下载GeoJSON" @click="downloadResult(file.filename, 'geojson')">JSON</el-button>
                <el-button size="small" type="danger" text @click="removeResultFile(file.filename)">&#x2715;</el-button>
              </div>
              <div v-if="expandedStats === file.filename" class="area-stats-panel">
                <div v-if="areaStatsLoading === file.filename" class="area-stats-loading">计算中...</div>
                <div v-else-if="areaStats[file.filename]">
                  <div class="area-stats-row"><span>重叠面积</span><span>{{ areaStats[file.filename].total_area_sqkm >= 0.01 ? areaStats[file.filename].total_area_sqkm.toFixed(2) + ' km²' : areaStats[file.filename].total_area_hectare?.toFixed(2) + ' ha' }}</span></div>
                  <div class="area-stats-row"><span>折合亩数</span><span>{{ areaStats[file.filename].total_area_mu?.toLocaleString() }} 亩</span></div>
                  <div class="area-stats-row"><span>冲突斑块</span><span>{{ areaStats[file.filename].polygon_count }} 个</span></div>
                </div>
                <div v-else-if="areaStatsError[file.filename]" class="area-stats-error">{{ areaStatsError[file.filename] }}</div>
              </div>
            </div>
          </div>
          <el-button size="small" type="danger" plain style="width:100%;margin-top:6px" @click="clearAnalysisResults">
            清除所有结果
          </el-button>
        </template>
      </div>
    </div>

    <div class="chat-bar" :class="{ collapsed: chatCollapsed }">
      <div class="chat-bar-header" @click="chatCollapsed = !chatCollapsed">
        <span class="chat-bar-title">智能分析助手 (Agent)</span>
        <span class="chat-bar-toggle">{{ chatCollapsed ? '展开' : '收起' }}</span>
      </div>
      <div v-show="!chatCollapsed" class="chat-bar-body">
        <div class="chat-messages" ref="chatMsgsRef">
          <div v-if="chatMessages.length === 0" class="chat-empty">说出您的需求，AI 将自主判断并执行分析</div>
          <div v-for="(msg, i) in chatMessages" :key="i" :class="['chat-msg', msg.role]">
            <div class="chat-msg-text">{{ msg.content }}</div>
          </div>
          <div v-if="chatLoading" class="chat-loading-line">
            <span class="chat-loading-spinner"></span>
            AI 思考中...（{{ chatElapsed }}s）
          </div>
        </div>
        <div class="chat-input-row">
          <input
            v-model="chatInput"
            class="chat-input"
            placeholder="描述您的分析需求..."
            @keyup.enter="sendChat"
          />
          <el-button size="small" type="primary" :disabled="!chatInput.trim() || chatLoading" :loading="chatLoading" @click="sendChat">
            发送
          </el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from "vue"
import maplibregl from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import { shpApi, qgisaiApi as qgisApi } from "@/api"
import { ElMessage, ElMessageBox } from "element-plus"

interface Category {
  key: string; label: string; color: string; description: string
}
interface LayerInfo {
  id: string; name: string; filename: string; category: string; color: string
  visible: boolean; featureCount: number; sourceId: string; fillId: string; lineId: string
  bounds?: [number, number, number, number]
  cachedGeojson?: GeoJSON.FeatureCollection
}
interface AnalysisFile {
  filename: string; size: number; modifiedTime: string; loaded: boolean; visible: boolean; featureCount?: number
}
interface AnalysisBatchGroup {
  batch_id: string; run_type: string; label: string; timestamp: string; files: AnalysisFile[]
}
interface ResultLayer { filename: string; sourceId: string; fillId: string; lineId: string }

const categories: Category[] = [
  { key: "urban_space", label: "城镇空间", color: "#52c41a", description: "经济发展功能城市化拓展区" },
  { key: "agricultural_space", label: "农业空间", color: "#faad14", description: "农业生产功能优化区" },
  { key: "ecological_space", label: "生态空间", color: "#ff4d4f", description: "生态保护功能控制区" },
  { key: "urban_boundary", label: "城镇开发边界", color: "#722ed1", description: "城镇发展控制线" },
  { key: "farmland_redline", label: "永久基本农田保护红线", color: "#1890ff", description: "农业生产控制线" },
  { key: "ecological_redline", label: "生态保护红线", color: "#13c2c2", description: "生态保护控制线" },
]

const BASEMAP_TILES: Record<string, string> = {
  street: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
  satellite: "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
  topo: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}",
}

const mapRef = ref<HTMLElement>()
const chatMsgsRef = ref<HTMLElement>()
const basemap = ref("street")

const panelPositions = reactive({
  upload: { left: 8, top: 8 },
  layers: { left: 296, top: 8 },
  export: { left: 776, top: 8 },
  results: { left: 1060, top: 8 },
})

function resetPanelPositions() {
  panelPositions.upload.left = 8
  panelPositions.upload.top = 8
  panelPositions.layers.left = 296
  panelPositions.layers.top = 8
  panelPositions.export.left = 776
  panelPositions.export.top = 8
  panelPositions.results.left = 1060
  panelPositions.results.top = 8
  ElMessage.success("面板位置已重置")
}

const panelWidths = reactive({
  upload: 280,
  layers: 200,
  export: 250,
  results: 400,
})

const draggingPanel = ref<string | null>(null)
const dragOffset = ref({ x: 0, y: 0 })
const wrapRef = ref<HTMLElement>()

function startDrag(e: MouseEvent, panelKey: string) {
  if ((e.target as HTMLElement).closest('.panel-body')) return
  draggingPanel.value = panelKey
  const panel = (e.currentTarget as HTMLElement).closest('.panel') as HTMLElement
  if (!panel) return
  const rect = panel.getBoundingClientRect()
  dragOffset.value = { x: e.clientX - rect.left, y: e.clientY - rect.top }
  document.addEventListener('mousemove', onDrag)
  document.addEventListener('mouseup', stopDrag)
}

function onDrag(e: MouseEvent) {
  if (!draggingPanel.value || !wrapRef.value) return
  const wrapRect = wrapRef.value.getBoundingClientRect()
  const w = panelWidths[draggingPanel.value as keyof typeof panelWidths] || 280
  let newLeft = e.clientX - wrapRect.left - dragOffset.value.x
  let newTop = e.clientY - wrapRect.top - dragOffset.value.y
  newLeft = Math.max(0, Math.min(newLeft, wrapRect.width - w - 8))
  newTop = Math.max(0, Math.min(newTop, wrapRect.height - 44 - 8))
  panelPositions[draggingPanel.value as keyof typeof panelPositions].left = newLeft
  panelPositions[draggingPanel.value as keyof typeof panelPositions].top = newTop
}

function stopDrag() {
  draggingPanel.value = null
  document.removeEventListener('mousemove', onDrag)
  document.removeEventListener('mouseup', stopDrag)
}

const uploadExpanded = ref(true)
const layersExpanded = ref(true)
const exportPanelExpanded = ref(true)
const resultsExpanded = ref(true)
const uploadingCat = ref("")
const isUploading = computed(() => uploadingCat.value !== "")
const layers = reactive<LayerInfo[]>([])
const categoryCounters = reactive<Record<string, number>>({})
const categoryFiles = reactive<Record<string, { shpName: string; fileCount: number; layerId: string }[]>>({})
const totalUploadedCount = computed(() => Object.values(categoryCounters).reduce((sum, n) => sum + n, 0))
const availableResults = reactive<AnalysisFile[]>([])
const availableBatches = reactive<AnalysisBatchGroup[]>([])
const resultLayerMap = new Map<string, ResultLayer>()
const resultLoading = ref(new Set<string>())

const expandedStats = ref("")
const expandedExport = ref("")
const areaStats = reactive<Record<string, any>>({})
const areaStatsLoading = ref("")
const areaStatsError = reactive<Record<string, string>>({})

const chatCollapsed = ref(false)
const chatInput = ref("")
const chatLoading = ref(false)
const chatTimer = ref<number | null>(null)
const chatElapsed = ref(0)
const chatMessages = reactive<{ role: string; content: string }[]>([])
const exportHistory = reactive<{ date: string; report_name: string; files: { name: string; size: number }[]; file_count: number }[]>([])
const categoryFilePaths: Record<string, string[]> = reactive({})

let map: maplibregl.Map
let resultPollTimer: number | null = null

function getCatColor(key: string) { return categories.find(c => c.key === key)?.color || "#999" }
function getCatLabel(key: string) { return categories.find(c => c.key === key)?.label || key }
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function pushChatMsg(role: string, content: string) {
  chatMessages.push({ role, content })
  nextTick(() => {
    if (chatMsgsRef.value) chatMsgsRef.value.scrollTop = chatMsgsRef.value.scrollHeight
  })
}

function startChatTimer() {
  chatElapsed.value = 0
  chatTimer.value = window.setInterval(() => { chatElapsed.value++ }, 1000)
}

function stopChatTimer() {
  if (chatTimer.value) { clearInterval(chatTimer.value); chatTimer.value = null }
  chatElapsed.value = 0
}

function initMap() {
  if (!mapRef.value) return
  map = new maplibregl.Map({
    container: mapRef.value,
    style: {
      version: 8,
      sources: { "amap-basemap": { type: "raster", tiles: [BASEMAP_TILES[basemap.value]], tileSize: 256, maxzoom: 18 } },
      layers: [{ id: "basemap", type: "raster", source: "amap-basemap" }],
    },
    center: [104.0, 30.0],
    zoom: 5,
    minZoom: 3,
    maxZoom: 18,
  })
  map.addControl(new maplibregl.NavigationControl(), "top-right")
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left")
}

function switchBasemap(value: string) {
  if (!map) return
  basemap.value = value
  const src = map.getSource("amap-basemap") as maplibregl.RasterTileSource
  if (src) src.setTiles([BASEMAP_TILES[value]])
}

function extendCoordToBounds(bounds: maplibregl.LngLatBounds, c: number[]) {
  if (!c || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return
  bounds.extend([c[0], c[1]])
}

function extendGeometryToBounds(bounds: maplibregl.LngLatBounds, geometry: GeoJSON.Geometry | undefined) {
  if (!geometry) return
  if (geometry.type === "GeometryCollection") {
    geometry.geometries.forEach((g) => extendGeometryToBounds(bounds, g))
    return
  }
  const coords = (geometry as GeoJSON.Point | GeoJSON.LineString | GeoJSON.Polygon).coordinates as any
  if (!coords) return
  switch (geometry.type) {
    case "Point":
      extendCoordToBounds(bounds, coords)
      break
    case "MultiPoint":
    case "LineString":
      coords.forEach((c: number[]) => extendCoordToBounds(bounds, c))
      break
    case "MultiLineString":
      coords.forEach((line: number[][]) => line.forEach((c) => extendCoordToBounds(bounds, c)))
      break
    case "Polygon":
      if (coords[0]) coords[0].forEach((c: number[]) => extendCoordToBounds(bounds, c))
      break
    case "MultiPolygon":
      coords.forEach((poly: number[][][]) => {
        if (poly?.[0]) poly[0].forEach((c: number[]) => extendCoordToBounds(bounds, c))
      })
      break
  }
}

function computeGeoJsonBounds(geojson: GeoJSON.FeatureCollection): [number, number, number, number] | null {
  const bounds = new maplibregl.LngLatBounds()
  geojson.features?.forEach((f) => extendGeometryToBounds(bounds, f.geometry))
  if (bounds.isEmpty()) return null
  const sw = bounds.getSouthWest()
  const ne = bounds.getNorthEast()
  return [sw.lng, sw.lat, ne.lng, ne.lat]
}

function fitGeoJsonBounds(geojson: GeoJSON.FeatureCollection): boolean {
  if (!map || !geojson.features?.length) return false
  const bounds = new maplibregl.LngLatBounds()
  geojson.features.forEach((f) => extendGeometryToBounds(bounds, f.geometry))
  if (bounds.isEmpty()) return false
  try {
    map.fitBounds(bounds, { padding: 40, maxZoom: 12 })
    return true
  } catch (err) {
    console.error("fitBounds failed:", err)
    return false
  }
}

function ensureMap(): maplibregl.Map {
  if (!map) throw new Error("地图未初始化")
  return map
}

async function refreshCategoryPaths() {
  const existingLayerMap = new Map<string, string>()
  for (const l of layers) {
    existingLayerMap.set(`${l.category}::${l.filename}`, l.id)
  }

  for (const cat of categories) {
    try {
      const res = await shpApi.listComplete(cat.key)
      const files: any[] = res.data.complete_shp_files || []
      if (files.length > 0) {
        categoryFilePaths[cat.key] = files.map((f: any) => f.file_path)
        categoryCounters[cat.key] = files.length

        const existingFiles = categoryFiles[cat.key] || []
        categoryFiles[cat.key] = files.map((f: any) => {
          const existing = existingFiles.find((e) => e.shpName.toLowerCase() === f.filename.toLowerCase())
          return {
            shpName: f.filename,
            fileCount: 1,
            layerId: existing?.layerId || existingLayerMap.get(`${cat.key}::${f.filename}`) || "",
          }
        })

        for (const f of files) {
          if (!layers.find(l => l.category === cat.key && l.filename === f.filename)) {
            try {
              const layer = await loadGeoJsonToMap(f.filename, cat.key, cat.color, f.filename)
              layers.push(layer)
              categoryFiles[cat.key]?.forEach(cf => {
                if (cf.shpName === f.filename) cf.layerId = layer.id
              })
            } catch (err) {
              console.error(`加载图层失败 ${cat.key}/${f.filename}:`, err)
            }
          }
        }
      } else {
        delete categoryFilePaths[cat.key]
        delete categoryCounters[cat.key]
        delete categoryFiles[cat.key]
      }
    } catch (err: any) {
      console.error("refreshCategoryPaths failed:", err?.message || err)
    }
  }
}

function toggleLayer(layer: LayerInfo) {
  if (!map) return
  const v = layer.visible ? "visible" : "none"
  if (map.getLayer(layer.fillId)) map.setLayoutProperty(layer.fillId, "visibility", v)
  if (map.getLayer(layer.lineId)) map.setLayoutProperty(layer.lineId, "visibility", v)
}

function removeLayer(layer: LayerInfo) {
  if (!map) return
  if (map.getLayer(layer.fillId)) map.removeLayer(layer.fillId)
  if (map.getLayer(layer.lineId)) map.removeLayer(layer.lineId)
  if (map.getSource(layer.sourceId)) map.removeSource(layer.sourceId)
  const idx = layers.findIndex((l) => l.id === layer.id)
  if (idx >= 0) layers.splice(idx, 1)

  const catFiles = categoryFiles[layer.category]
  if (catFiles) {
    const fileIdx = catFiles.findIndex((f) => f.layerId === layer.id)
    if (fileIdx >= 0) catFiles.splice(fileIdx, 1)
    if (catFiles.length === 0) {
      delete categoryFiles[layer.category]
      delete categoryCounters[layer.category]
      delete categoryFilePaths[layer.category]
    } else {
      categoryCounters[layer.category] = catFiles.length
    }
  }
}

async function zoomToLayer(layer: LayerInfo) {
  if (!map) return
  try {
    if (layer.bounds) {
      map.fitBounds(layer.bounds, { padding: 40, maxZoom: 12 })
      return
    }
    if (layer.cachedGeojson?.features?.length) {
      if (fitGeoJsonBounds(layer.cachedGeojson)) return
      ElMessage.warning("无法定位：坐标范围无效")
      return
    }
    const res = await shpApi.getGeoJson(layer.filename, layer.category)
    const geojson = res.data as GeoJSON.FeatureCollection
    if (!geojson?.features?.length) {
      ElMessage.warning("无法定位：该图层没有要素")
      return
    }
    layer.cachedGeojson = geojson
    layer.bounds = computeGeoJsonBounds(geojson) ?? undefined
    if (fitGeoJsonBounds(geojson)) return
    ElMessage.warning("无法定位：坐标范围无效")
  } catch (err: any) {
    console.error("zoomToLayer failed:", err)
    const detail = err?.response?.data?.detail
    ElMessage.warning(typeof detail === "string" ? `无法定位：${detail}` : "无法定位")
  }
}

async function zoomToResult(filename: string) {
  if (!map) return
  let rl = resultLayerMap.get(filename)
  if (!rl) {
    const ok = await loadResultGeoJson(filename)
    if (!ok) return
    rl = resultLayerMap.get(filename)
  }
  if (!rl) { ElMessage.warning("文件加载失败"); return }
  try {
    const res = await qgisApi.getResultGeoJson(filename)
    const geojson = res.data
    if (geojson?.features?.length) {
      const file = availableResults.find(f => f.filename === filename)
      if (file) { file.loaded = true; file.visible = true }
      fitGeoJsonBounds(geojson)
    } else {
      ElMessage.warning("无法定位：该结果没有要素")
    }
  } catch {
    ElMessage.warning("无法定位")
  }
}

async function loadGeoJsonToMap(filename: string, category: string, color: string, displayName?: string): Promise<LayerInfo> {
  const m = ensureMap()
  const res = await shpApi.getGeoJson(filename, category)
  const geojson = res.data
  const safeName = `${category}_${filename.replace(".shp", "").replace(/[^a-zA-Z0-9]/g, "_")}_${Date.now()}`
  const sourceId = `src-${safeName}`
  const fillId = `${sourceId}-fill`
  const lineId = `${sourceId}-line`

  if (m.getSource(sourceId)) m.removeSource(sourceId)
  m.addSource(sourceId, { type: "geojson", data: geojson })
  m.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": color, "fill-opacity": 0.25 } })
  m.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": color, "line-width": 1.5 } })
  fitGeoJsonBounds(geojson)
  const bounds = computeGeoJsonBounds(geojson)

  return {
    id: sourceId, name: displayName || filename, filename, category, color, visible: true,
    featureCount: geojson.features?.length || 0, sourceId, fillId, lineId,
    bounds: bounds ?? undefined,
    cachedGeojson: geojson,
  }
}

async function handleCategoryUpload(e: Event, category: string) {
  const input = e.target as HTMLInputElement
  const files = input.files
  if (!files || files.length === 0) return

  const fileArray = Array.from(files)
  const shpFiles = fileArray.filter((f) =>
    [".shp", ".shx", ".dbf", ".prj", ".sbn", ".sbx", ".xml", ".cpg"].some((ext) => f.name.toLowerCase().endsWith(ext))
  )
  const shpMainFiles = shpFiles.filter((f) => f.name.toLowerCase().endsWith(".shp"))
  if (shpMainFiles.length === 0) { ElMessage.warning("请至少包含一个.shp文件"); input.value = ""; return }

  const shpFileName = shpMainFiles[0].name.toLowerCase()
  const existingFiles = categoryFiles[category] || []
  const existingIndex = existingFiles.findIndex((f) => f.shpName.toLowerCase() === shpFileName)

  if (existingIndex >= 0) {
    const action = await ElMessageBox.confirm(
      `已存在同名文件 "${shpMainFiles[0].name}"，请选择操作：`,
      "文件已存在",
      { confirmButtonText: "覆盖", cancelButtonText: "取消", type: "warning", distinguishCancelAndClose: true }
    ).catch((e) => e)
    if (action !== "confirm") { input.value = ""; return }
    const oldLayerId = existingFiles[existingIndex].layerId
    const oldLayer = layers.find((l) => l.id === oldLayerId)
    if (oldLayer) removeLayer(oldLayer)
  }

  uploadingCat.value = category
  try {
    const formData = new FormData()
    shpFiles.forEach((f) => formData.append("files", f))
    formData.append("category", category)
    const uploadRes = await shpApi.uploadMultiple(formData)

    if (existingIndex < 0) {
      if (!categoryCounters[category]) categoryCounters[category] = 0
      categoryCounters[category]++
    }

    if (uploadRes.data?.warnings?.length > 0) {
      ElMessage.warning(`警告:\n${uploadRes.data.warnings.join('\n')}`)
    }

    const catObj = categories.find((c) => c.key === category)
    const displayName = `${catObj?.label || category}-${categoryCounters[category]}`
    let layer: LayerInfo | undefined
    if (catObj) {
      layer = await loadGeoJsonToMap(shpMainFiles[0].name, category, catObj.color, displayName)
      layers.push(layer)
    }

    if (!categoryFiles[category]) categoryFiles[category] = []
    const entry = { shpName: shpMainFiles[0].name, fileCount: shpFiles.length, layerId: layer?.id || "" }
    if (existingIndex >= 0) {
      categoryFiles[category][existingIndex] = entry
    } else {
      categoryFiles[category].push(entry)
    }

    await refreshCategoryPaths()
  } catch (err: any) {
    ElMessage.error(err?.message || "上传失败")
  } finally {
    uploadingCat.value = ""
    input.value = ""
  }
}

async function loadResultGeoJson(filename: string): Promise<boolean> {
  const m = ensureMap()
  try {
    const geoRes = await qgisApi.getResultGeoJson(filename)
    const geojson = geoRes.data
    if (!geojson || !geojson.features) { ElMessage.warning(`${filename} 无数据`); return false }

    const featureCount: number = geojson.features?.length || 0
    if (featureCount === 0) {
      ElMessage.info(`${filename} 分析结果为空 (两个图层无空间重叠)`)
      const file = availableResults.find((f) => f.filename === filename)
      if (file) { file.loaded = true; file.visible = true; file.featureCount = 0 }
      return true
    }

    const sourceId = `result-${filename.replace(".geojson", "").replace(".shp", "").replace(/[^a-zA-Z0-9]/g, "_")}`
    const fillId = `${sourceId}-fill`
    const lineId = `${sourceId}-line`
    if (m.getSource(sourceId)) return true

    m.addSource(sourceId, { type: "geojson", data: geojson })
    m.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": "#ff8c00", "fill-opacity": 0.3 } })
    m.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": "#ff8c00", "line-width": 2 } })
    resultLayerMap.set(filename, { filename, sourceId, fillId, lineId })

    const file = availableResults.find((f) => f.filename === filename)
    if (file) { file.loaded = true; file.visible = true; file.featureCount = featureCount }
    return true
  } catch (err: any) {
    console.error("[loadResultGeoJson]", filename, err)
    ElMessage.error(err?.response?.data?.detail || `加载 ${filename} 失败: ${err?.message || '未知错误'}`)
    return false
  }
}

async function toggleResultFile(file: AnalysisFile, on: boolean) {
  if (!map) return
  if (on && !resultLayerMap.has(file.filename)) {
    resultLoading.value.add(file.filename)
    const ok = await loadResultGeoJson(file.filename)
    resultLoading.value.delete(file.filename)
    if (!ok) return
  }
  const rl = resultLayerMap.get(file.filename)
  if (rl) {
    const v = on ? "visible" : "none"
    if (map.getLayer(rl.fillId)) map.setLayoutProperty(rl.fillId, "visibility", v)
    if (map.getLayer(rl.lineId)) map.setLayoutProperty(rl.lineId, "visibility", v)
  }
  file.visible = on
}

async function pollResults() {
  try {
    const res = await qgisApi.getResults()
    const groups: any[] = Array.isArray(res.data) ? res.data : []
    if (!Array.isArray(groups)) return

    const oldVisible = new Map<string, boolean>()
    for (const r of availableResults) oldVisible.set(r.filename, r.visible)

    const allFiles: AnalysisFile[] = []
    const newBatches: AnalysisBatchGroup[] = []

    for (const g of groups) {
      const batchFiles: AnalysisFile[] = (g.files || []).map((f: any) => ({
        filename: f.filename,
        size: f.size || 0,
        modifiedTime: f.modified_time || "",
        loaded: resultLayerMap.has(f.filename),
        visible: resultLayerMap.has(f.filename) ? (oldVisible.get(f.filename) ?? false) : false,
        featureCount: undefined,
      }))
      for (const file of batchFiles) {
        if (file.loaded) {
          const rl = resultLayerMap.get(file.filename)
          if (rl && map) {
            const source = map.getSource(rl.sourceId) as any
            const data = source?._data || (map as any).style.sourceCaches?.[rl.sourceId]?._source?.data
            if (data?.features) file.featureCount = data.features.length
          }
        }
      }
      newBatches.push({
        batch_id: g.batch_id || "",
        run_type: g.run_type || "",
        label: g.label || "",
        timestamp: g.timestamp || "",
        files: batchFiles,
      })
      allFiles.push(...batchFiles)
    }

    availableResults.splice(0, availableResults.length, ...allFiles)
    availableBatches.splice(0, availableBatches.length, ...newBatches)
  } catch (err: any) {
    console.error("刷新结果列表失败:", err?.message || err)
  }
}

function refreshResults() { pollResults(); ElMessage.success("已刷新") }

function removeResultFile(filename: string) {
  const rl = resultLayerMap.get(filename)
  if (map && rl) {
    if (map.getLayer(rl.fillId)) map.removeLayer(rl.fillId)
    if (map.getLayer(rl.lineId)) map.removeLayer(rl.lineId)
    if (map.getSource(rl.sourceId)) map.removeSource(rl.sourceId)
  }
  resultLayerMap.delete(filename)
  const idx = availableResults.findIndex((f) => f.filename === filename)
  if (idx >= 0) availableResults.splice(idx, 1)
  for (let i = availableBatches.length - 1; i >= 0; i--) {
    const bi = availableBatches[i].files.findIndex((f) => f.filename === filename)
    if (bi >= 0) {
      availableBatches[i].files.splice(bi, 1)
      if (availableBatches[i].files.length === 0) availableBatches.splice(i, 1)
    }
  }
}

async function clearAnalysisResults() {
  try { await qgisApi.clearResults() } catch { }
  if (map) {
    for (const [, rl] of resultLayerMap) {
      if (map.getLayer(rl.fillId)) map.removeLayer(rl.fillId)
      if (map.getLayer(rl.lineId)) map.removeLayer(rl.lineId)
      if (map.getSource(rl.sourceId)) map.removeSource(rl.sourceId)
    }
  }
  resultLayerMap.clear()
  resultLoading.value.clear()
  availableResults.splice(0)
  availableBatches.splice(0)
  expandedStats.value = ""
  for (const k of Object.keys(areaStats)) delete areaStats[k]
  for (const k of Object.keys(areaStatsError)) delete areaStatsError[k]
}

async function clearAllUploads() {
  try {
    await ElMessageBox.confirm(
      "将删除所有已上传数据和分析结果！此操作不可撤销，确定继续？",
      "警告",
      { confirmButtonText: "确定", cancelButtonText: "取消", type: "warning" }
    )
  } catch { return }

  for (const l of [...layers]) removeLayer(l)
  await clearAnalysisResults()
  try {
    await shpApi.clearAll()
    for (const k of Object.keys(categoryFilePaths)) delete categoryFilePaths[k]
    for (const k of Object.keys(categoryCounters)) delete categoryCounters[k]
    for (const k of Object.keys(categoryFiles)) delete categoryFiles[k]
    ElMessage.success("已清除所有数据")
  } catch { ElMessage.warning("后端清理失败，前端已清理") }
}

async function toggleAreaStats(filename: string) {
  if (expandedStats.value === filename) { expandedStats.value = ""; return }
  expandedStats.value = filename
  if (areaStats[filename]) return

  areaStatsLoading.value = filename
  try {
    const res = await qgisApi.getAreaStats(filename)
    if (res.data.success) { areaStats[filename] = res.data.statistics; delete areaStatsError[filename] }
  } catch (err: any) {
    areaStatsError[filename] = err?.response?.data?.detail || "面积统计失败"
  } finally {
    areaStatsLoading.value = ""
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click()
  document.body.removeChild(a); URL.revokeObjectURL(url)
}

async function downloadResult(filename: string, format: "shp" | "geojson") {
  try {
    if (format === "geojson") {
      const res = await qgisApi.exportGeoJson(filename)
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data])
      triggerDownload(blob, filename.replace(".shp", ".geojson"))
    } else {
      const res = await qgisApi.downloadResult(filename)
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data])
      triggerDownload(blob, filename)
    }
  } catch { ElMessage.error(`下载 ${filename} 失败`) }
}

async function sendChat() {
  const msg = chatInput.value.trim()
  if (!msg) return
  chatInput.value = ""
  chatLoading.value = true
  chatMessages.push({ role: "user", content: msg })
  await nextTick()
  if (chatMsgsRef.value) chatMsgsRef.value.scrollTop = chatMsgsRef.value.scrollHeight

  startChatTimer()
  try {
    const history = chatMessages.slice(0, -1).map(m => ({ role: m.role, content: m.content }))
    const res = await qgisApi.agentChat(msg, history)
    pushChatMsg("assistant", res.data.reply)

    const calls: string[] = res.data.function_calls || []
    if (calls.includes("run_full_cross_detect") || calls.includes("run_pair_analysis")) {
      await pollResults()
      ElMessage.success("分析结果已更新")
    }
    if (calls.includes("clear_uploaded_data")) {
      for (const l of [...layers]) removeLayer(l)
      for (const k of Object.keys(categoryFilePaths)) delete categoryFilePaths[k]
      for (const k of Object.keys(categoryCounters)) delete categoryCounters[k]
      for (const k of Object.keys(categoryFiles)) delete categoryFiles[k]
      await clearAnalysisResults()
      ElMessage.success("数据已清除")
    }
    if (calls.includes("export_report")) {
      await fetchExportHistory()
      ElMessage.success("报告已导出")
    }
  } catch (err: any) {
    const detail = err?.code === "ECONNABORTED" ? "请求超时" : (err?.response?.data?.detail || err?.message || "未知错误")
    pushChatMsg("assistant", `抱歉，服务暂时不可用：${detail}`)
  } finally {
    stopChatTimer()
    chatLoading.value = false
  }
}

async function fetchExportHistory() {
  try {
    const res = await qgisApi.getExportHistory()
    exportHistory.splice(0, exportHistory.length)
    for (const item of res.data.history || []) exportHistory.push(item)
  } catch (err: any) {
    console.error("fetchExportHistory failed:", err?.message || err)
  }
}

async function downloadExportZip(date: string, reportName: string) {
  try {
    const res = await qgisApi.downloadExport(date, reportName)
    const blob = res.data instanceof Blob ? res.data : new Blob([res.data])
    triggerDownload(blob, `${reportName}.zip`)
  } catch { ElMessage.error("下载导出文件失败") }
}

function downloadExportFile(date: string, reportName: string, filename: string) {
  const url = `/api/v1/qgisai/export-download-file?date=${encodeURIComponent(date)}&report_name=${encodeURIComponent(reportName)}&filename=${encodeURIComponent(filename)}`
  const a = document.createElement("a")
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click()
  document.body.removeChild(a)
}

onMounted(async () => {
  initMap()
  await refreshCategoryPaths()
  pollResults()
  fetchExportHistory()
  resultPollTimer = window.setInterval(pollResults, 30000)
})

onUnmounted(() => {
  if (resultPollTimer) clearInterval(resultPollTimer)
  if (chatTimer.value) clearInterval(chatTimer.value)
  map?.remove()
})
</script>

<style scoped>
.sanqu-wrap {
  position: relative;
  width: 100%;
  height: 100%;
}

.center {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  padding-bottom: 380px;
}

.map {
  width: 100%;
  height: 100%;
}

.basemap-switch {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 10;
  background: rgba(255,255,255,0.9);
  border-radius: 6px;
  padding: 4px;
}

.panel {
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  overflow: visible;
  box-shadow: 0 2px 12px rgba(0,0,0,0.1);
  display: flex;
  flex-direction: column;
  position: absolute;
  z-index: 20;
  transition: box-shadow 0.2s;
}

.panel.dragging {
  box-shadow: 0 8px 24px rgba(0,0,0,0.2);
  z-index: 100;
  cursor: grabbing;
}

.upload-panel { width: 280px; max-height: calc(100vh - 420px); overflow-y: auto; }
.layers-panel { width: 300px; }
.results-panel { width: 430px; max-height: calc(100vh - 420px); overflow-y: auto; }
.export-panel { width: 400px; max-height: calc(100vh - 420px); overflow-y: auto; }

.panel-header.drag-handle { cursor: grab; }
.panel-header.drag-handle:active { cursor: grabbing; }

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 36px;
  padding: 0 12px;
  cursor: pointer;
  user-select: none;
  background: #fafafa;
  flex-shrink: 0;
}

.panel-header:hover { background: #f0f2f5; }
.panel-title { font-size: 14px; color: #303133; font-weight: 500; white-space: nowrap; }
.panel-toggle { font-size: 11px; color: #909399; white-space: nowrap; flex-shrink: 0; }

.panel-body {
  padding: 0 10px 10px;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: visible;
}

.section-desc { font-size: 11px; color: #909399; margin-bottom: 6px; }
.empty-hint { color: #c0c4cc; font-size: 12px; padding: 8px 0; }

.layer-item, .result-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  font-size: 12px;
}

.layer-dot { font-size: 14px; line-height: 1; flex-shrink: 0; }
.layer-info { flex: 1; min-width: 0; }
.layer-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #303133; }
.layer-count { display: block; font-size: 11px; color: #909399; }

.category-card {
  padding: 8px;
  margin-bottom: 4px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}

.cat-header { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.cat-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
.cat-name { font-size: 13px; font-weight: 600; color: #303133; }

.upload-btn { width: 100%; position: relative; overflow: hidden; }
.file-input-overlay { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }

.cat-counter { font-size: 10px; color: #67c23a; margin-left: auto; }
.cat-files { margin-top: 6px; }
.cat-file-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 2px 6px;
  background: #f0f9eb;
  border-radius: 3px;
  font-size: 11px;
  margin-bottom: 2px;
}
.cat-file-name { color: #303133; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 150px; }
.cat-file-count { color: #67c23a; flex-shrink: 0; }
.upload-note { font-size: 11px; color: #e6a23c; margin-top: 8px; }

.result-summary { font-size: 11px; color: #e6a23c; margin-bottom: 4px; }
.result-loading { font-size: 11px; color: #e6a23c; flex-shrink: 0; }

.chat-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 100;
  background: #fff;
  border-top: 1px solid #e4e7ed;
  box-shadow: 0 -2px 8px rgba(0,0,0,0.06);
  display: flex;
  flex-direction: column;
  height: 420px;
  overflow: hidden;
  transition: height 0.2s ease;
}

.chat-bar.collapsed {
  height: 36px;
}

.chat-bar-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 36px;
  padding: 0 16px;
  cursor: pointer;
  user-select: none;
  background: #fafafa;
  flex-shrink: 0;
}

.chat-bar-header:hover { background: #f0f2f5; }
.chat-bar-title { font-size: 14px; color: #409eff; font-weight: 600; }
.chat-bar-toggle { font-size: 11px; color: #909399; }

.chat-bar-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 0 16px 8px;
  overflow: hidden;
}

.chat-messages {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;
  font-size: 13px;
}

.chat-empty { color: #c0c4cc; text-align: center; padding: 20px; font-size: 13px; }

.chat-msg { margin-bottom: 8px; }
.chat-msg.user .chat-msg-text { background: #ecf5ff; color: #303133; }
.chat-msg.assistant .chat-msg-text { background: #f5f7fa; color: #303133; }
.chat-msg.system .chat-msg-text { background: #fdf6ec; color: #e6a23c; font-size: 12px; }
.chat-msg-text { padding: 6px 10px; border-radius: 6px; line-height: 1.5; white-space: pre-wrap; }

.chat-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding-top: 8px;
  border-top: 1px solid #ebeef5;
  flex-shrink: 0;
}

.chat-input {
  flex: 1;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  padding: 8px 12px;
  font-size: 14px;
  outline: none;
}

.chat-input:focus { border-color: #409eff; }

.chat-loading-line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: #fdf6ec;
  border-radius: 6px;
  font-size: 12px;
  color: #e6a23c;
  margin-bottom: 4px;
  animation: pulse 1.5s infinite;
}

.chat-loading-spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  border: 2px solid #e6a23c;
  border-top-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.6; }
}

.batch-group { margin-bottom: 8px; }
.batch-header { display: flex; align-items: center; gap: 6px; padding: 4px 8px; background: #fafafa; border-radius: 4px; font-size: 12px; color: #666; }
.batch-icon { font-size: 13px; }
.batch-label { flex: 1; font-weight: 500; }
.batch-count { color: #999; font-size: 11px; }
.result-item-wrap { border-bottom: 1px solid #f0f0f0; }
.result-item-wrap:last-child { border-bottom: none; }

.download-btn-small {
  padding: 2px 4px !important;
  font-size: 10px !important;
  min-width: 24px;
  flex-shrink: 0;
}

.export-history-item {
  padding: 4px 0;
  border-bottom: 1px solid #f0f0f0;
  font-size: 12px;
}
.export-history-date { color: #909399; font-size: 11px; }
.export-history-name { color: #303133; font-weight: 500; }
.export-history-files { color: #67c23a; font-size: 11px; }
.export-history-header { display: flex; justify-content: space-between; align-items: center; cursor: pointer; padding: 2px 0; }
.export-history-header:hover { background: #f5f7fa; }
.export-history-info { flex: 1; min-width: 0; }
.export-history-arrow { font-size: 10px; color: #909399; flex-shrink: 0; margin-left: 6px; }
.export-history-detail { margin-top: 4px; padding: 6px 8px; background: #fafafa; border-radius: 4px; border: 1px solid #ebeef5; }
.export-file-row { display: flex; align-items: center; gap: 6px; padding: 2px 0; font-size: 11px; }
.export-file-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #606266; }
.export-file-size { color: #909399; flex-shrink: 0; }

.area-stats-panel {
  margin: 4px 0 8px 22px;
  padding: 6px 8px;
  background: #f9fafb;
  border-radius: 4px;
  border: 1px solid #ebeef5;
  font-size: 11px;
}
.area-stats-row {
  display: flex;
  justify-content: space-between;
  padding: 2px 0;
  color: #606266;
}
.area-stats-row span:last-child { font-weight: 600; color: #e6a23c; }
.area-stats-loading { color: #909399; font-size: 11px; padding: 4px 0; }
.area-stats-error { color: #f56c6c; font-size: 11px; padding: 4px 0; }
</style>
