<template>
  <div class="sanqu-wrap" ref="wrapRef">
    <div class="center">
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
        <template v-if="!uploadExpanded"><span class="panel-title">AI 引导上传</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">AI 引导上传</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="uploadExpanded" class="panel-body">
        <template v-if="workflow.state.value === 'INTENT_PARSING'">
          <p class="section-desc">请在下方聊天栏描述您的分析需求，AI 将引导您分步上传数据。</p>
          <p class="upload-note">例如："我想检测城镇空间和生态红线的冲突"</p>
        </template>
        <template v-else-if="workflow.state.value === 'WAITING_UPLOAD'">
          <p class="section-desc">当前上传：<strong>{{ workflow.currentUploadType.value ? getCatLabel(workflow.currentUploadType.value) : '' }}</strong></p>
          <div class="category-card current-upload-type">
            <div class="cat-header">
              <span class="cat-dot" :style="{ background: getCatColor(workflow.currentUploadType.value) }"></span>
              <span class="cat-name">{{ getCatLabel(workflow.currentUploadType.value) || '未知类型' }}</span>
              <span v-if="categoryCounters[workflow.currentUploadType.value]" class="cat-counter">已上传 {{ categoryCounters[workflow.currentUploadType.value] }} 个</span>
            </div>
            <el-button size="small" class="upload-btn" :disabled="uploadingCat === workflow.currentUploadType.value" :loading="uploadingCat === workflow.currentUploadType.value">
              <input
                type="file"
                accept=".shp,.shx,.dbf,.prj,.sbn,.sbx,.xml,.cpg"
                multiple
                class="file-input-overlay"
                @change="(e: Event) => handleCategoryUpload(e, workflow.currentUploadType.value!)"
              />
              选择文件
            </el-button>
            <div v-if="categoryFiles[workflow.currentUploadType.value]?.length" class="cat-files">
              <div v-for="(f, i) in categoryFiles[workflow.currentUploadType.value]" :key="i" class="cat-file-row">
                <span class="cat-file-name">{{ f.shpName }}</span>
                <span class="cat-file-count">{{ f.fileCount }} 文件</span>
              </div>
            </div>
          </div>
          <div v-if="workflow.pendingTypes.value.length > 1" class="pending-types-section">
            <p class="pending-label">后续还需上传：</p>
            <div v-for="typeKey in workflow.pendingTypes.value.filter(t => t !== workflow.currentUploadType.value)" :key="typeKey" class="pending-type-row">
              <span class="cat-dot" :style="{ background: getCatColor(typeKey) }"></span>
              <span>{{ getCatLabel(typeKey) }}</span>
            </div>
          </div>
          <div class="upload-actions">
            <el-button size="small" text type="info" @click="skipUploadType">跳过此类型</el-button>
            <el-select v-model="reassignType" size="small" placeholder="修改分类" style="width:140px" clearable @change="onReassignType">
              <el-option v-for="cat in categories" :key="cat.key" :label="cat.label" :value="cat.key" />
            </el-select>
          </div>
          <p class="upload-note">请同时选择 .shp 及其相关文件（.shx .dbf .prj）</p>
          <div class="panel-footer">
            <el-button size="small" type="primary" style="width:100%" @click="finalizeUploadStep" :disabled="isUploading">
              完成上传
            </el-button>
            <el-button size="small" type="danger" style="width:100%;margin-top:4px;margin-left:0" @click="clearAllUploads" :disabled="isUploading">
              清除所有上传
            </el-button>
          </div>
        </template>
        <template v-else-if="workflow.state.value === 'ALL_UPLOADED' || workflow.state.value === 'DONE'">
          <p class="section-desc" v-if="workflow.uploadedCount.value === 0">暂无已上传数据</p>
          <template v-else>
            <p class="section-desc">已上传 {{ workflow.uploadedCount.value }} 类数据</p>
            <div v-for="cat in categories" :key="cat.key" class="category-card" v-show="workflow.uploadedCategories[cat.key]">
              <div class="cat-header">
                <span class="cat-dot" :style="{ background: cat.color }"></span>
                <span class="cat-name">{{ cat.label }}</span>
                <span v-if="workflow.uploadedCategories[cat.key]" class="cat-counter">{{ workflow.uploadedCategories[cat.key].totalFeatures }} 斑块</span>
              </div>
            </div>
            <div class="upload-actions">
              <el-button size="small" type="primary" @click="uploadMoreData">继续上传</el-button>
              <el-button size="small" type="danger" @click="clearAllUploads" :disabled="isUploading">清除全部</el-button>
            </div>
          </template>
        </template>
        <template v-else>
          <p class="section-desc">正在分析中，请稍候...</p>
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

    <div class="panel detect-panel" :class="{ expanded: detectExpanded, dragging: draggingPanel === 'detect' }"
         :style="{ left: panelPositions.detect.left + 'px', top: panelPositions.detect.top + 'px' }">
      <div class="panel-header drag-handle" @mousedown="(e) => startDrag(e, 'detect')" @click="detectExpanded = !detectExpanded">
        <template v-if="!detectExpanded"><span class="panel-title">冲突检测</span><span class="panel-toggle">展开 ▼</span></template>
        <template v-else><span class="panel-title">冲突检测</span><span class="panel-toggle">收起 ▲</span></template>
      </div>
      <div v-if="detectExpanded" class="panel-body">
        <div v-if="workflow.confirmedAnalysis.value" class="ai-suggestion-box">
          <p class="ai-suggest-label">AI 建议分析</p>
          <p class="ai-suggest-desc">{{ workflow.confirmedAnalysis.value.label }}</p>
          <div class="ai-suggest-actions">
            <el-button size="small" type="success" style="width:60%" :loading="analysisRunning" @click="runAISuggestedAnalysis">
              确认执行
            </el-button>
            <el-button size="small" text type="info" style="width:40%" @click="workflow.confirmedAnalysis.value = null">
              自行选择
            </el-button>
          </div>
        </div>
        <div v-else-if="workflow.state.value === 'ALL_UPLOADED'" class="analysis-choices-box">
          <p class="ai-suggest-label">可选分析</p>
          <el-checkbox-group v-model="checkedChoices">
            <div v-for="c in workflow.suggestAnalysisChoices()" :key="c.label" class="choice-row">
              <el-checkbox :label="c.label" :value="c.label" size="small" />
            </div>
          </el-checkbox-group>
          <el-button v-if="checkedChoices.length" size="small" type="primary" style="width:100%;margin-top:4px" @click="runSelectedAnalysis">
            执行选中分析 ({{ checkedChoices.length }})
          </el-button>
        </div>
        <div class="form-row">
          <label>源图层 A</label>
          <el-select v-model="manualSource" size="small" placeholder="选择源图层" style="width:100%">
            <el-option v-for="f in availableForAnalysis" :key="f.key" :label="f.label" :value="f.key" />
          </el-select>
        </div>
        <div class="form-row" v-if="manualAlgorithm !== 'buffer'">
          <label>目标图层 B</label>
          <el-select v-model="manualTarget" size="small" placeholder="选择目标图层" style="width:100%">
            <el-option v-for="f in availableTargetsForAnalysis" :key="f.key" :label="f.label" :value="f.key" />
          </el-select>
        </div>
        <div class="form-row">
          <label>分析算法</label>
          <el-select v-model="manualAlgorithm" size="small" style="width:100%">
            <el-option v-for="a in algorithms" :key="a.value" :label="a.label" :value="a.value" />
          </el-select>
        </div>
        <div class="form-row" v-if="manualAlgorithm === 'buffer' || manualAlgorithm === 'buffer_intersection'">
          <label>缓冲距离 (米)</label>
          <el-input-number v-model="bufferDistance" size="small" :min="1" :max="1000000" :step="100" style="width:100%" />
        </div>
        <el-button type="success" size="small" style="width:100%;margin-top:6px" :loading="analysisRunning" :disabled="!canRunAnalysis" @click="runManualAnalysis">
          执行分析
        </el-button>
        <el-button type="warning" size="small" style="width:100%;margin-top:6px;margin-left:0" :loading="complianceRunning" @click="runComplianceCheck">
          一键合规检测
        </el-button>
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
            <div class="export-history-date">{{ item.date }}</div>
            <div class="export-history-name">{{ item.report_name }}</div>
            <div class="export-history-files">{{ item.file_count }} 个文件</div>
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
        <div v-if="availableResults.length === 0" class="empty-hint">暂无分析结果</div>
        <template v-else>
          <p class="result-summary">共 {{ availableResults.length }} 文件</p>
          <div v-for="file in availableResults" :key="file.filename" class="result-item-wrap">
            <div class="result-item">
              <span class="layer-dot" style="color: #ff8c00">●</span>
              <div class="layer-info" style="cursor:pointer" @click="zoomToResult(file.filename)">
                <span class="layer-name" :title="file.filename">{{ file.filename }}</span>
                <span class="layer-count">{{ formatSize(file.size) }}</span>
              </div>
              <el-button size="small" text type="primary" @click="interpretResult(file)" title="AI解读">解</el-button>
              <el-button size="small" text type="success" @click="toggleAreaStats(file.filename)" title="面积统计">{{ expandedStats === file.filename ? '收' : '查' }}</el-button>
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
          <el-button size="small" type="danger" plain style="width:100%;margin-top:6px" @click="clearAnalysisResults">
            清除所有结果
          </el-button>
          <el-button size="small" type="primary" plain style="width:100%;margin-top:6px;margin-left:0" @click="exportAnalysisReport" :disabled="exportingReport">
            {{ exportingReport ? '生成报告中...' : '导出报告' }}
          </el-button>
        </template>
      </div>
    </div>

    <div class="chat-bar" :class="{ expanded: chatExpanded }">
      <div class="chat-bar-header" @click="chatExpanded = !chatExpanded">
        <span class="chat-bar-title">分析解读</span>
        <span class="chat-bar-toggle">{{ chatExpanded ? '收起' : '展开' }}</span>
      </div>
      <div v-if="chatExpanded" class="chat-bar-body">
        <div class="chat-messages" ref="chatMsgsRef">
          <div v-if="chatMessages.length === 0" class="chat-empty">输入问题，解读分析结果</div>
          <div v-for="(msg, i) in chatMessages" :key="i" :class="['chat-msg', msg.role]">
            <div class="chat-msg-text">{{ msg.content }}</div>
          </div>
        </div>
        <div class="chat-input-row">
          <input
            v-model="chatInput"
            class="chat-input"
            placeholder="输入你想了解的问题..."
            @keyup.enter="sendChat"
          />
          <el-button size="small" type="primary" :disabled="!chatInput.trim()" @click="sendChat">
            发送
          </el-button>
          <el-button size="small" text @click="sendAnalysisSummary">总结当前结果</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onUnmounted, nextTick } from "vue"
import maplibregl from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import { shpApi, qgisApi, aiApi } from "@/api"
import { useWorkflowState } from "@/composables/useWorkflowState"
import { ElMessage, ElMessageBox } from "element-plus"

interface Category {
  key: string; label: string; color: string; description: string
}
interface LayerInfo {
  id: string; name: string; filename: string; category: string; color: string
  visible: boolean; featureCount: number; sourceId: string; fillId: string; lineId: string
  // geojson 不再存储，从 source 中按需获取
}
interface AnalysisFile {
  filename: string; size: number; modifiedTime: string; loaded: boolean; visible: boolean; featureCount?: number
}
interface ResultLayer { filename: string; sourceId: string; fillId: string; lineId: string
  // geojson 不再存储，从 source 中按需获取
}
interface AlgorithmItem { value: string; label: string }

const categories: Category[] = [
  { key: "urban_space", label: "城镇空间", color: "#52c41a", description: "经济发展功能城市化拓展区" },
  { key: "agricultural_space", label: "农业空间", color: "#faad14", description: "农业生产功能优化区" },
  { key: "ecological_space", label: "生态空间", color: "#ff4d4f", description: "生态保护功能控制区" },
  { key: "urban_boundary", label: "城镇开发边界", color: "#722ed1", description: "城镇发展控制线" },
  { key: "farmland_redline", label: "永久基本农田保护红线", color: "#1890ff", description: "农业生产控制线" },
  { key: "ecological_redline", label: "生态保护红线", color: "#13c2c2", description: "生态保护控制线" },
]

const algorithms: AlgorithmItem[] = [
  { value: "intersection", label: "相交分析 (Intersection)" },
  { value: "clip", label: "裁剪分析 (Clip)" },
  { value: "union", label: "合并分析 (Union)" },
  { value: "dissolve", label: "融合分析 (Dissolve)" },
  { value: "buffer", label: "缓冲分析 (Buffer)" },
  { value: "buffer_intersection", label: "缓冲叠加分析 (Buffer+Intersect)" },
  { value: "spatial_join", label: "空间连接 (Spatial Join)" },
]

const algoLabels: Record<string, string> = Object.fromEntries(algorithms.map(a => [a.value, a.label]))

const BASEMAP_TILES: Record<string, string> = {
  street: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
  satellite: "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
  topo: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}",
}

const mapRef = ref<HTMLElement>()
const chatMsgsRef = ref<HTMLElement>()
const basemap = ref("street")

// 面板位置状态
const panelPositions = reactive({
  upload: { left: 8, top: 8 },
  layers: { left: 296, top: 8 },
  detect: { left: 776, top: 8 },
  export: { left: 1060, top: 8 },
  results: { left: 1320, top: 8 },
})

// 重置面板位置
function resetPanelPositions() {
  panelPositions.upload.left = 8
  panelPositions.upload.top = 8
  panelPositions.layers.left = 296
  panelPositions.layers.top = 8
  panelPositions.detect.left = 776
  panelPositions.detect.top = 8
  panelPositions.export.left = 1060
  panelPositions.export.top = 8
  panelPositions.results.left = 1320
  panelPositions.results.top = 8
  ElMessage.success("面板位置已重置")
}

// 面板宽度
const panelWidths = reactive({
  upload: 280,
  layers: 200,
  detect: 280,
  export: 250,
  results: 560,
})

// 拖拽状态
const draggingPanel = ref<string | null>(null)
const dragOffset = ref({ x: 0, y: 0 })
const wrapRef = ref<HTMLElement>()

function startDrag(e: MouseEvent, panelKey: string) {
  if ((e.target as HTMLElement).closest('.panel-body')) return
  draggingPanel.value = panelKey
  const panel = (e.currentTarget as HTMLElement).closest('.panel') as HTMLElement
  if (!panel) return
  const rect = panel.getBoundingClientRect()
  dragOffset.value = {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  }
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
const detectExpanded = ref(true)
const exportPanelExpanded = ref(true)
const resultsExpanded = ref(true)
const uploadingCat = ref("")
const isUploading = computed(() => uploadingCat.value !== "")
const layers = reactive<LayerInfo[]>([])
const categoryCounters = reactive<Record<string, number>>({})
const categoryFiles = reactive<Record<string, { shpName: string; fileCount: number; layerId: string }[]>>({})
const availableResults = reactive<AnalysisFile[]>([])
const resultLayerMap = new Map<string, ResultLayer>()
const resultLoading = ref(new Set<string>())

const analysisRunning = ref(false)
const manualSource = ref("")
const manualTarget = ref("")
const manualAlgorithm = ref("intersection")
const bufferDistance = ref(1000)
const complianceRunning = ref(false)
const exportingReport = ref(false)
const exportHistory = reactive<{ date: string; report_name: string; files: { name: string; size: number }[]; file_count: number }[]>([])

const expandedStats = ref("")
const areaStats = reactive<Record<string, any>>({})
const areaStatsLoading = ref("")
const areaStatsError = reactive<Record<string, string>>({})

// 切换算法时清空不合适的值
watch(() => manualAlgorithm.value, (algo) => {
  if (algo === 'buffer') {
    manualTarget.value = "" // buffer 不需要目标图层
  }
  if ((algo === 'intersection' || algo === 'clip' || algo === 'union' || algo === 'dissolve' || algo === 'spatial_join' || algo === 'buffer_intersection') && !manualTarget.value) {
    // 如果切换回需要双图层的算法，且目标为空，尝试自动选择
    const targets = availableTargetsForAnalysis.value
    if (targets.length > 0) manualTarget.value = targets[0].key
  }
})

// 是否可以执行分析
const canRunAnalysis = computed(() => {
  if (!manualSource.value) return false
  const twoLayerAlgos = ['intersection', 'clip', 'union', 'dissolve', 'spatial_join', 'buffer_intersection']
  if (twoLayerAlgos.includes(manualAlgorithm.value) && !manualTarget.value) return false
  return true
})

const chatExpanded = ref(false)
const chatInput = ref("")
const chatMessages = reactive<{ role: string; content: string }[]>([])

const categoryFilePaths: Record<string, string[]> = reactive({})

const workflow = useWorkflowState()
const reassignType = ref("")
const checkedChoices = ref<string[]>([])

let map: maplibregl.Map
let resultPollTimer: number | null = null
let aiTimer: number | null = null
let aiTimerLoadingIdx: number = -1

function startAITimer(baseMsg: string, loadingIdx: number) {
  stopAITimer()
  aiTimerLoadingIdx = loadingIdx
  let elapsed = 0
  chatMessages[loadingIdx] = { role: "assistant", content: `${baseMsg} (${elapsed}s)` }
  aiTimer = window.setInterval(() => {
    elapsed++
    if (elapsed <= 300) {
      chatMessages[loadingIdx] = { role: "assistant", content: `${baseMsg} (${elapsed}s)` }
    } else {
      stopAITimer()
    }
  }, 1000)
}

function stopAITimer() {
  if (aiTimer !== null) {
    clearInterval(aiTimer)
    aiTimer = null
    aiTimerLoadingIdx = -1
  }
}

function getCatColor(key: string) { return categories.find(c => c.key === key)?.color || "#999" }
function getCatLabel(key: string) { return categories.find(c => c.key === key)?.label || key }
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const availableForAnalysis = computed(() => {
  return [...layers].map(l => ({ key: `${l.category}::${l.filename}`, label: `${getCatLabel(l.category)} - ${l.filename}` }))
})

// 目标图层列表：排除已选的源图层，且仅在非 buffer 算法时显示
const availableTargetsForAnalysis = computed(() => {
  return availableForAnalysis.value.filter(f => f.key !== manualSource.value)
})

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

function fitGeoJsonBounds(geojson: any) {
  if (!geojson.features?.length) return
  const bounds = new maplibregl.LngLatBounds()
  geojson.features.forEach((f: any) => {
    const coords = f.geometry?.coordinates
    if (!coords) return
    let flat: number[][] = []
    if (f.geometry.type === "Polygon") flat = coords[0]
    else if (f.geometry.type === "MultiPolygon") {
      for (const poly of coords) {
        if (poly?.[0]) poly[0].forEach((c: number[]) => bounds.extend(c as [number, number]))
      }
      return
    } else if (f.geometry.type === "LineString") flat = coords
    else if (f.geometry.type === "Point") flat = [coords]
    if (flat) flat.forEach((c) => bounds.extend(c as [number, number]))
  })
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 40, maxZoom: 12 })
}

function ensureMap(): maplibregl.Map {
  if (!map) throw new Error("地图未初始化")
  return map
}

async function refreshCategoryPaths() {
  // 保留现有 layers 的映射关系 (key -> layerId)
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

        // 重建 categoryFiles 并尝试复用已有 layerId
        const existingFiles = categoryFiles[cat.key] || []
        categoryFiles[cat.key] = files.map((f: any) => {
          const existing = existingFiles.find((e) => e.shpName.toLowerCase() === f.filename.toLowerCase())
          return {
            shpName: f.filename,
            fileCount: 1,
            layerId: existing?.layerId || existingLayerMap.get(`${cat.key}::${f.filename}`) || "",
          }
        })

        // 页面刷新后，需要将后端存在的文件重新加载到地图和 layers 数组
        for (const f of files) {
          const layerKey = `${cat.key}::${f.filename}`
          // 检查该分类文件是否已存在于 layers 中
          if (!layers.find(l => l.category === cat.key && l.filename === f.filename)) {
            try {
              const layer = await loadGeoJsonToMap(f.filename, cat.key, cat.color, f.filename)
              // 重要：将图层添加到 layers 数组，这样"图层管理"和"自定义分析"才能显示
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
        // 该分类没有文件时清理相关状态
        delete categoryFilePaths[cat.key]
        delete categoryCounters[cat.key]
        delete categoryFiles[cat.key]
      }
    } catch {}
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

  // 同步清理 categoryFiles 中对应的记录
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

function zoomToLayer(layer: LayerInfo) {
  if (!map) return
  const source = map.getSource(layer.sourceId) as maplibregl.GeoJSONSource
  if (!source) { ElMessage.warning("图层数据未找到"); return }
  const data = source._data || (map as any).style.sourceCaches?.[layer.sourceId]?._source?.data
  if (!data?.features?.length) { ElMessage.warning("无法定位"); return }
  fitGeoJsonBounds(data)
}

async function zoomToResult(filename: string) {
  if (!map) return
  let rl = resultLayerMap.get(filename)

  // 如果未加载，先加载
  if (!rl) {
    const ok = await loadResultGeoJson(filename)
    if (!ok) return
    rl = resultLayerMap.get(filename)
  }

  if (!rl) { ElMessage.warning("文件未加载失败"); return }

  // 从 source 中获取数据
  const source = map.getSource(rl.sourceId) as maplibregl.GeoJSONSource
  const data = source?._data || (map as any).style.sourceCaches?.[rl.sourceId]?._source?.data
  if (!data?.features?.length) { ElMessage.warning("无法定位"); return }

  // 更新列表中的可见状态
  const file = availableResults.find(f => f.filename === filename)
  if (file) {
    file.loaded = true
    file.visible = true
  }

  fitGeoJsonBounds(data)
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

  return {
    id: sourceId, name: displayName || filename, filename, category, color, visible: true,
    featureCount: geojson.features?.length || 0, sourceId, fillId, lineId,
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

  // 检测同名文件
  const existingFiles = categoryFiles[category] || []
  const existingIndex = existingFiles.findIndex((f) => f.shpName.toLowerCase() === shpFileName)
  if (existingIndex >= 0) {
    const action = await ElMessageBox.confirm(
      `已存在同名文件 "${shpMainFiles[0].name}"，请选择操作：`,
      "文件已存在",
      {
        confirmButtonText: "覆盖",
        cancelButtonText: "取消",
        type: "warning",
        distinguishCancelAndClose: true,
      }
    ).catch((e) => e)
    if (action !== "confirm") { input.value = ""; return }

    // 覆盖：删除旧图层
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

    // 覆盖时不用增加计数（因为旧记录已被删除替换）
    const isOverwrite = existingIndex >= 0
    if (!isOverwrite) {
      if (!categoryCounters[category]) categoryCounters[category] = 0
      categoryCounters[category]++
    }
    const num = categoryCounters[category]

    if (uploadRes.data?.warnings?.length > 0) {
      ElMessage.warning(`部分SHP文件缺少必需文件:\n${uploadRes.data.warnings.join('\n')}`)
    } else if (uploadRes.data?.success === false) {
      ElMessage.warning(`上传完成但存在问题:\n${uploadRes.data.message}`)
    }

    const catObj = categories.find((c) => c.key === category)
    let layer: LayerInfo | undefined
    if (catObj) {
      const displayName = `${catObj.label}-${num}`
      layer = await loadGeoJsonToMap(shpMainFiles[0].name, category, catObj.color, displayName)
      layers.push(layer)
    }

    // 更新 categoryFiles
    if (!categoryFiles[category]) categoryFiles[category] = []
    if (existingIndex >= 0) {
      categoryFiles[category][existingIndex] = {
        shpName: shpMainFiles[0].name,
        fileCount: shpFiles.length,
        layerId: layer?.id || "",
      }
    } else {
      categoryFiles[category].push({
        shpName: shpMainFiles[0].name,
        fileCount: shpFiles.length,
        layerId: layer?.id || "",
      })
    }

    await refreshCategoryPaths()

    const uploadedCatKey = workflow.currentUploadType.value
    if (uploadedCatKey && catObj && layer) {
      workflow.addUploadedCategory(uploadedCatKey, catObj.label, [{
        shpName: shpMainFiles[0].name,
        fileCount: shpFiles.length,
      }], layer.featureCount)
    }
  } catch (err: any) {
    ElMessage.error(err?.message || "上传失败")
    workflow.setError("UPLOAD_FAILED", { category: getCatLabel(category) })
  } finally {
    uploadingCat.value = ""
    input.value = ""
  }
}

function skipUploadType() {
  if (!workflow.currentUploadType.value) return
  const next = workflow.skipCurrentType()
  if (next) {
    ElMessage.info(`已跳过，当前上传类型：${getCatLabel(next)}`)
  } else {
    ElMessage.info("所有类型已完成或已跳过")
    workflow.finalizeUpload()
  }
}

function onReassignType(newType: string) {
  if (!newType || !workflow.currentUploadType.value) return
  workflow.changeCategory(workflow.currentUploadType.value, newType)
  ElMessage.info(`已重新指定为：${getCatLabel(newType)}`)
  reassignType.value = ""
}

function finalizeUploadStep() {
  if (isUploading.value) { ElMessage.warning("还有文件正在上传中"); return }
  const guidanceMsg = workflow.finalizeUpload()
  chatMessages.push({ role: "system", content: guidanceMsg })
}

function uploadMoreData() {
  if (workflow.pendingTypes.value.length > 0) {
    workflow.transition("WAITING_UPLOAD")
  } else {
    workflow.transition("INTENT_PARSING")
    ElMessage.info("请在聊天栏重新描述您的分析需求")
  }
}

async function runAISuggestedAnalysis() {
  const analysis = workflow.confirmedAnalysis.value
  if (!analysis || !analysis.sourceKey || !analysis.targetKey) {
    ElMessage.warning("AI 建议不可用，请手动选择")
    return
  }

  const srcKey = availableForAnalysis.value.find(f => f.key.startsWith(analysis.sourceKey!))
  const tgtKey = availableTargetsForAnalysis.value.find(f => f.key.startsWith(analysis.targetKey!))
  if (!srcKey) { ElMessage.warning("源图层数据未找到"); return }
  if (!tgtKey) { ElMessage.warning("目标图层数据未找到"); return }

  manualSource.value = srcKey.key
  manualTarget.value = tgtKey.key
  manualAlgorithm.value = analysis.algorithm || "intersection"

  await runManualAnalysis()
}

async function runSelectedAnalysis() {
  if (checkedChoices.value.length === 0) return
  const allChoices = workflow.suggestAnalysisChoices()
  for (const label of checkedChoices.value) {
    const choice = allChoices.find(c => c.label === label)
    if (!choice || !choice.sourceKey || !choice.targetKey) continue
    const srcKey = availableForAnalysis.value.find(f => f.key.startsWith(choice.sourceKey!))
    const tgtKey = availableTargetsForAnalysis.value.find(f => f.key.startsWith(choice.targetKey!))
    if (!srcKey || !tgtKey) continue
    manualSource.value = srcKey.key
    manualTarget.value = tgtKey.key
    manualAlgorithm.value = choice.algorithm || "intersection"
    await runManualAnalysis()
  }
}

async function runManualAnalysis() {
  if (!canRunAnalysis.value) {
    ElMessage.warning("请选择源图层" + (manualAlgorithm.value !== 'buffer' ? "和目标图层" : "")); return
  }
  analysisRunning.value = true
  try {
    let path_a: string
    let path_b: string | undefined

    if (manualAlgorithm.value === "buffer") {
      // buffer 只需要源图层
      const [srcCat] = manualSource.value.split("::")
      const pairRes = await shpApi.resolvePair(srcCat, srcCat)
      path_a = pairRes.data.path_a
    } else {
      // 双图层分析
      const [srcCat] = manualSource.value.split("::")
      const [tgtCat] = manualTarget.value.split("::")
      const pairRes = await shpApi.resolvePair(srcCat, tgtCat)
      path_a = pairRes.data.path_a
      path_b = pairRes.data.path_b
    }

    const params: Record<string, any> = { input_layer: path_a }
    if (manualAlgorithm.value === "buffer") {
      params.distance = bufferDistance.value
    } else if (manualAlgorithm.value === "buffer_intersection") {
      params.overlay_layer = path_b
      params.distance = bufferDistance.value
    } else {
      params.overlay_layer = path_b
    }

    await qgisApi.runSync({
      task_type: manualAlgorithm.value,
      parameters: params
    })

    ElMessage.success("分析完成")
    await pollResults()
  } catch {
    ElMessage.error("分析请求失败")
  } finally {
    analysisRunning.value = false
  }
}

async function loadResultGeoJson(filename: string): Promise<boolean> {
  const m = ensureMap()
  try {
    const geoRes = await qgisApi.getResultGeoJson(filename)
    const geojson = geoRes.data
    if (!geojson) { ElMessage.warning(`${filename} 无数据`); return false }

    const sourceId = `result-${filename.replace(".geojson", "").replace(".shp", "").replace(/[^a-zA-Z0-9]/g, "_")}`
    const fillId = `${sourceId}-fill`
    const lineId = `${sourceId}-line`
    if (m.getSource(sourceId)) return true

    m.addSource(sourceId, { type: "geojson", data: geojson })
    m.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": "#ff8c00", "fill-opacity": 0.3 } })
    m.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": "#ff8c00", "line-width": 2 } })
    resultLayerMap.set(filename, { filename, sourceId, fillId, lineId })

    const file = availableResults.find((f) => f.filename === filename)
    if (file) {
      file.loaded = true
      file.visible = true
      file.featureCount = geojson.features?.length || 0
    }
    return true
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.detail || `加载 ${filename} 失败`)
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
    file.visible = on
  }
}

async function pollResults() {
  try {
    const res = await qgisApi.getResults()
    const results: any[] = Array.isArray(res.data) ? res.data : (res.data.files || res.data.results || [])
    if (!Array.isArray(results)) return

    const updatedFiles: AnalysisFile[] = results.map((r: any) => ({
      filename: r.filename,
      size: r.size || 0,
      modifiedTime: r.modified_time || "",
      // 只标记已加载的结果，暂不自动加载新结果
      loaded: resultLayerMap.has(r.filename),
      visible: resultLayerMap.has(r.filename) && availableResults.find(a => a.filename === r.filename)?.visible,
      featureCount: undefined,
    }))
    for (const file of updatedFiles) {
      if (file.loaded) {
        const rl = resultLayerMap.get(file.filename)
        if (rl && map) {
          const source = map.getSource(rl.sourceId) as maplibregl.GeoJSONSource
          const data = source?._data || (map as any).style.sourceCaches?.[rl.sourceId]?._source?.data
          if (data?.features) file.featureCount = data.features.length
        }
      }
    }
    availableResults.splice(0, availableResults.length, ...updatedFiles)
    availableResults.sort((a, b) => b.modifiedTime > a.modifiedTime ? -1 : 1)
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
}

async function clearAnalysisResults() {
  try { await qgisApi.clearResults() } catch (err: any) { ElMessage.warning("后端清理失败，前端已清理") }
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
  expandedStats.value = ""
  for (const k of Object.keys(areaStats)) delete areaStats[k]
  for (const k of Object.keys(areaStatsError)) delete areaStatsError[k]
}

async function clearAllUploads() {
  try {
    await ElMessageBox.confirm(
      "将删除所有已上传数据！此操作不可撤销，确定继续？",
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
    workflow.reset()
    ElMessage.success("已清除所有上传内容")
  } catch { ElMessage.warning("后端清理失败，前端已清理"); workflow.reset() }
}

async function toggleAreaStats(filename: string) {
  if (expandedStats.value === filename) {
    expandedStats.value = ""
    return
  }
  expandedStats.value = filename
  if (areaStats[filename]) return

  areaStatsLoading.value = filename
  try {
    const res = await qgisApi.getAreaStats(filename)
    if (res.data.success) {
      areaStats[filename] = res.data.statistics
      delete areaStatsError[filename]
    }
  } catch (err: any) {
    areaStatsError[filename] = err?.response?.data?.detail || "面积统计失败"
  } finally {
    areaStatsLoading.value = ""
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

async function downloadResult(filename: string, format: "shp" | "geojson") {
  try {
    if (format === "geojson") {
      const res = await qgisApi.exportGeoJson(filename)
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data])
      const outName = filename.replace(".shp", ".geojson")
      triggerDownload(blob, outName)
    } else {
      const res = await qgisApi.downloadResult(filename)
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data])
      triggerDownload(blob, filename)
    }
  } catch {
    ElMessage.error(`下载 ${filename} 失败`)
  }
}

async function runComplianceCheck() {
  complianceRunning.value = true
  chatExpanded.value = true
  await nextTick()
  chatMessages.push({ role: "user", content: "运行一键合规检测..." })
  const loadingIdx = chatMessages.length
  chatMessages.push({ role: "assistant", content: "正在执行合规检测，请稍候..." })
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)

  try {
    const res = await qgisApi.runComplianceCheck()
    const data = res.data
    const parts: string[] = []
    parts.push(`合规检测完成: 共 ${data.total_rules} 条规则，执行 ${data.rules_executed} 条`)

    if (data.conflicts_found > 0) {
      parts.push(`发现 ${data.conflicts_found} 处冲突:`)
      for (const r of data.results) {
        if (r.status === "conflict") {
          parts.push(`  [冲突] ${r.rule}: ${r.conflict_count} 个重叠斑块，面积 ${r.conflict_area_hectare?.toFixed(2)} 公顷`)
        } else if (r.status === "ok") {
          parts.push(`  [合规] ${r.rule}: 未发现冲突`)
        } else if (r.status === "skipped") {
          parts.push(`  [跳过] ${r.rule}: ${r.reason}`)
        } else {
          parts.push(`  [错误] ${r.rule}: ${r.reason}`)
        }
      }
    } else {
      parts.push("所有规则均通过，未发现合规冲突")
    }

    chatMessages[loadingIdx] = { role: "assistant", content: parts.join("\n") }
    pollResults()
  } catch (err: any) {
    chatMessages[loadingIdx] = { role: "assistant", content: `合规检测失败: ${err?.response?.data?.detail || err?.message || "未知错误"}` }
  } finally {
    complianceRunning.value = false
  }
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)
}

function extractSpatialSummary(geojson: any): string {
  const features = geojson?.features
  if (!features || features.length === 0) return "该结果文件不包含任何空间要素（分析结果为空，未产生重叠或有效区域）"
  const parts: string[] = []
  parts.push(`要素总数: ${features.length}`)
  const geomTypes = new Set<string>()
  for (const f of features) { if (f.geometry?.type) geomTypes.add(f.geometry.type) }
  parts.push(`几何类型: ${[...geomTypes].join(', ')}`)
  const polyFeatures = features.filter((f: any) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon')
  if (polyFeatures.length > 0) {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity
    for (const f of polyFeatures) {
      const coords = f.geometry?.coordinates
      if (!coords) continue
      const findCoords = (arr: any): number[][] => {
        if (Array.isArray(arr[0]) && typeof arr[0][0] === 'number') return [arr as number[]]
        return arr.flatMap(findCoords)
      }
      try {
        for (const [lon, lat] of findCoords(coords)) {
          if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon
          if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat
        }
      } catch {}
    }
    if (isFinite(minLon)) parts.push(`多边形空间范围: 经度 ${minLon.toFixed(4)}~${maxLon.toFixed(4)}, 纬度 ${minLat.toFixed(4)}~${maxLat.toFixed(4)}`)
  }
  const first = features[0]
  if (first?.properties) {
    const keys = Object.keys(first.properties).filter((k: string) => k !== 'id' && k !== 'index').slice(0, 8)
    if (keys.length > 0) parts.push(`属性字段: ${keys.map(k => `${k}=${first.properties[k]}`).join(', ')}`)
  }
  return parts.join('\n')
}

function buildAnalysisContext(): string {
  const parts: string[] = []
  for (const f of availableResults) {
    if (f.loaded) {
      let detail = ""
      const rl = resultLayerMap.get(f.filename)
      if (rl && map) {
        const rawData: any = (map as any).style.sourceCaches?.[rl.sourceId]?._source?.data
        if (rawData?.features) {
          detail = `, ${rawData.features.length} 要素`
          const types = new Set(rawData.features.map((f: any) => f.geometry?.type).filter(Boolean))
          if (types.size > 0) detail += `, 类型: ${[...types].join(' ')}`
        }
      }
      parts.push(`结果文件 ${f.filename}${detail || `, ${f.featureCount || '?'} 要素`}`)
    }
  }
  return parts.join('\n')
}

async function sendChat() {
  const msg = chatInput.value.trim()
  if (!msg) return
  chatInput.value = ""
  chatMessages.push({ role: "user", content: msg })

  if (workflow.state.value === "INTENT_PARSING") {
    const matchedTypes = workflow.parseIntent(msg)
    if (matchedTypes.length === 0) {
      chatMessages.push({ role: "system", content: "未能识别您提到的数据类型，请明确说明要分析的三区三线类型。" })
      return
    }
    const guidanceMsg = workflow.startUploadFlow(matchedTypes)
    chatMessages.push({ role: "system", content: guidanceMsg })
    return
  }

  const loadingIdx = chatMessages.length
  chatMessages.push({ role: "assistant", content: "正在分析... (0s)" })
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)

  startAITimer("AI 正在分析中", loadingIdx)
  try {
    const context = buildAnalysisContext()
    const res = await aiApi.chat(msg, context)
    stopAITimer()
    chatMessages[loadingIdx] = { role: "assistant", content: res.data.reply }
  } catch (err: any) {
    stopAITimer()
    const detail = err?.code === "ECONNABORTED" ? "请求超时（130秒），LM Studio 模型响应过慢" : (err?.response?.data?.detail || err?.message || "未知错误")
    chatMessages[loadingIdx] = { role: "assistant", content: `分析服务暂不可用：${detail}` }
  }
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)
}

async function sendAnalysisSummary() {
  const context = buildAnalysisContext()
  if (!context) { ElMessage.warning("暂无分析结果"); return }
  chatInput.value = "请总结当前的冲突检测结果，指出主要问题和建议"
  await sendChat()
}

async function exportAnalysisReport() {
  if (availableResults.length === 0) { ElMessage.warning("暂无分析结果"); return }
  exportingReport.value = true
  try {
    const filenames = availableResults.map(f => f.filename)
    const reportRes = await qgisApi.generateReport({
      result_files: filenames,
      source_categories: workflow.uploadedLabels.value,
    })
    const reportJson = reportRes.data.report

    const exportRes = await qgisApi.exportReport({
      report_name: `${workflow.uploadedLabels.value.join('×') || '面积统计'}_冲突分析`,
      result_files: filenames,
      report_json: reportJson,
    })
    ElMessage.success(`报告已导出: ${exportRes.data.export_path}`)
    await fetchExportHistory()

    chatExpanded.value = true
    chatMessages.push({ role: "system", content: `报告已导出到: ${exportRes.data.files.join(', ')}` })
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.detail || "报告生成失败")
  } finally {
    exportingReport.value = false
  }
}

async function fetchExportHistory() {
  try {
    const res = await qgisApi.getExportHistory()
    exportHistory.splice(0, exportHistory.length)
    for (const item of res.data.history || []) {
      exportHistory.push(item)
    }
  } catch { }
}

async function interpretResult(file: AnalysisFile) {
  chatExpanded.value = true
  await nextTick()

  const filename = file.filename.toLowerCase()
  let question = ""
  if (filename.includes("buffer") && filename.includes("intersection")) {
    question = `请解读缓冲叠加分析结果 "${file.filename}"，分析缓冲范围内的用地构成特征和潜在冲突`
  } else if (filename.includes("buffer")) {
    question = `请解读缓冲区分析结果 "${file.filename}"，说明缓冲范围的特征和覆盖情况`
  } else if (filename.includes("intersection")) {
    question = `请解读相交分析结果 "${file.filename}"，指出两个图层的重叠区域及冲突情况`
  } else if (filename.includes("clip")) {
    question = `请解读裁剪分析结果 "${file.filename}"，说明裁剪后的区域特征`
  } else if (filename.includes("union")) {
    question = `请解读合并分析结果 "${file.filename}"，说明合并后的区域构成`
  } else if (filename.includes("dissolve")) {
    question = `请解读融合分析结果 "${file.filename}"，说明融合后的要素特征`
  } else if (filename.includes("spatial_join")) {
    question = `请解读空间连接结果 "${file.filename}"，说明空间关系匹配情况`
  } else {
    question = `请解读分析结果 "${file.filename}"，说明其主要内容和意义`
  }

  chatMessages.push({ role: "user", content: question })
  const loadingIdx = chatMessages.length
  chatMessages.push({ role: "assistant", content: "正在加载空间数据..." })
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)

  let spatialSummary = ""
  try {
    const geoRes = await qgisApi.getResultGeoJson(file.filename)
    const geojson = geoRes.data
    if (geojson) {
      spatialSummary = extractSpatialSummary(geojson)
      file.featureCount = geojson.features?.length || 0
      file.loaded = true
    } else {
      spatialSummary = "该结果文件无法读取空间数据"
    }
  } catch {
    spatialSummary = "空间数据加载失败，可能文件已被删除或格式不正确"
  }

  chatMessages[loadingIdx] = { role: "assistant", content: "空间数据加载完成，AI模型(qwen/qwen3.5-9b)正在分析... (0s)" }
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)

  startAITimer("空间数据加载完成，AI模型(qwen/qwen3.5-9b)正在分析中", loadingIdx)
  try {
    const context = [
      `结果文件: ${file.filename}`,
      `文件大小: ${formatSize(file.size)}`,
      spatialSummary,
    ].join('\n')
    const res = await aiApi.chat(question, context)
    stopAITimer()
    chatMessages[loadingIdx] = { role: "assistant", content: res.data.reply }
  } catch (err: any) {
    stopAITimer()
    const detail = err?.code === "ECONNABORTED" ? "请求超时（130秒），模型推理耗时过长，可尝试简化问题" : (err?.response?.data?.detail || err?.message || "未知错误")
    chatMessages[loadingIdx] = { role: "assistant", content: `解读失败：${detail}` }
  }
  await nextTick()
  chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight)
}

onMounted(async () => {
  initMap()
  await refreshCategoryPaths()
  fetchExportHistory()
  resultPollTimer = window.setInterval(pollResults, 30000)
  pollResults()
})

onUnmounted(() => {
  if (resultPollTimer) clearInterval(resultPollTimer)
  stopAITimer()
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
  padding-bottom: 36px;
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

.upload-panel {
  width: 280px;
}


.layers-panel {
  width: 300px;
}

.detect-panel {
  width: 480px;
}

.results-panel {
  width: 560px;
}

.panel-header.drag-handle {
  cursor: grab;
}

.panel-header.drag-handle:active {
  cursor: grabbing;
}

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

.section {
  border-bottom: 1px solid #ebeef5;
  padding-bottom: 10px;
  margin-bottom: 10px;
}

.section h3 {
  font-size: 14px;
  margin-bottom: 6px;
  color: #303133;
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
  margin-bottom: 6px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}

.cat-header { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.cat-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
.cat-name { font-size: 13px; font-weight: 600; color: #303133; }
.cat-desc { font-size: 11px; color: #909399; margin-bottom: 6px; }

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
.upload-content {
  overflow-y: auto;
  max-height: 600px;
  padding-right: 2px;
}
.pending-types-section {
  margin-top: 8px;
  padding: 6px 8px;
  background: #f5f7fa;
  border-radius: 4px;
}
.pending-label { font-size: 11px; color: #909399; margin: 0 0 4px; }
.pending-type-row { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #606266; padding: 2px 0; }
.upload-actions { display: flex; gap: 6px; margin-top: 8px; align-items: center; }
.current-upload-type { border: 1px solid #409eff; }
.panel-footer {
  padding: 8px 0 4px;
  border-top: 1px solid #ebeef5;
  margin-top: 8px;
  flex-shrink: 0;
}

.ai-suggestion-box {
  padding: 8px;
  background: #ecf5ff;
  border: 1px solid #b3d8ff;
  border-radius: 4px;
  margin-bottom: 8px;
}
.ai-suggest-label { font-size: 11px; color: #409eff; font-weight: 500; margin: 0 0 4px; }
.ai-suggest-desc { font-size: 13px; color: #303133; margin: 0 0 6px; }
.ai-suggest-actions { display: flex; gap: 6px; }
.analysis-choices-box {
  padding: 8px;
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
  border-radius: 4px;
  margin-bottom: 8px;
}
.choice-row { padding: 2px 0; }

.form-row { margin-bottom: 6px; }
.form-row label { display: block; font-size: 11px; color: #909399; margin-bottom: 2px; }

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
  transition: height 0.2s;
  height: 36px;
  overflow: hidden;
}

.chat-bar.expanded { height: 280px; }

.chat-bar-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 36px;
  padding: 0 16px;
  cursor: pointer;
  user-select: none;
  background: #fafafa;
}

.chat-bar-header:hover { background: #f0f2f5; }
.chat-bar-title { font-size: 13px; color: #606266; font-weight: 500; }
.chat-bar-toggle { font-size: 11px; color: #909399; }

.chat-bar-body {
  height: calc(100% - 36px);
  display: flex;
  flex-direction: column;
  padding: 0 16px 8px;
}

.chat-messages {
  flex: 1;
  overflow-y: auto;
  padding: 6px 0;
  font-size: 13px;
}

.chat-empty { color: #c0c4cc; text-align: center; padding: 20px; font-size: 12px; }

.chat-msg { margin-bottom: 8px; }
.chat-msg.user .chat-msg-text { background: #ecf5ff; color: #303133; }
.chat-msg.assistant .chat-msg-text { background: #f5f7fa; color: #303133; }
.chat-msg-text { padding: 6px 10px; border-radius: 6px; line-height: 1.5; white-space: pre-wrap; }

.chat-input-row {
  display: flex;
  gap: 6px;
  align-items: center;
  padding-top: 6px;
  border-top: 1px solid #ebeef5;
}

.chat-input {
  flex: 1;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  padding: 6px 10px;
  font-size: 13px;
  outline: none;
}

.chat-input:focus { border-color: #409eff; }

.result-item-wrap {
  border-bottom: 1px solid #f0f0f0;
}
.result-item-wrap:last-child {
  border-bottom: none;
}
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
.area-stats-row span:last-child {
  font-weight: 600;
  color: #e6a23c;
}
.area-stats-loading {
  color: #909399;
  font-size: 11px;
  padding: 4px 0;
}
.area-stats-error {
  color: #f56c6c;
  font-size: 11px;
  padding: 4px 0;
}
</style>
