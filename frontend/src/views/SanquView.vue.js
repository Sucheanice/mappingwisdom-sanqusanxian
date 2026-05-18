import { ref, reactive, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { shpApi, qgisApi, aiApi } from "@/api";
import { useWorkflowState } from "@/composables/useWorkflowState";
import { ElMessage, ElMessageBox } from "element-plus";
const categories = [
    { key: "urban_space", label: "城镇空间", color: "#52c41a", description: "经济发展功能城市化拓展区" },
    { key: "agricultural_space", label: "农业空间", color: "#faad14", description: "农业生产功能优化区" },
    { key: "ecological_space", label: "生态空间", color: "#ff4d4f", description: "生态保护功能控制区" },
    { key: "urban_boundary", label: "城镇开发边界", color: "#722ed1", description: "城镇发展控制线" },
    { key: "farmland_redline", label: "永久基本农田保护红线", color: "#1890ff", description: "农业生产控制线" },
    { key: "ecological_redline", label: "生态保护红线", color: "#13c2c2", description: "生态保护控制线" },
];
const algorithms = [
    { value: "intersection", label: "相交分析 (Intersection)" },
    { value: "clip", label: "裁剪分析 (Clip)" },
    { value: "union", label: "合并分析 (Union)" },
    { value: "dissolve", label: "融合分析 (Dissolve)" },
    { value: "buffer", label: "缓冲分析 (Buffer)" },
    { value: "buffer_intersection", label: "缓冲叠加分析 (Buffer+Intersect)" },
    { value: "spatial_join", label: "空间连接 (Spatial Join)" },
];
const algoLabels = Object.fromEntries(algorithms.map(a => [a.value, a.label]));
const BASEMAP_TILES = {
    street: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
    satellite: "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
    topo: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}",
};
const mapRef = ref();
const chatMsgsRef = ref();
const basemap = ref("street");
// 面板位置状态
const panelPositions = reactive({
    upload: { left: 8, top: 8 },
    layers: { left: 296, top: 8 },
    detect: { left: 776, top: 8 },
    export: { left: 1060, top: 8 },
    results: { left: 1320, top: 8 },
});
// 重置面板位置
function resetPanelPositions() {
    panelPositions.upload.left = 8;
    panelPositions.upload.top = 8;
    panelPositions.layers.left = 296;
    panelPositions.layers.top = 8;
    panelPositions.detect.left = 776;
    panelPositions.detect.top = 8;
    panelPositions.export.left = 1060;
    panelPositions.export.top = 8;
    panelPositions.results.left = 1320;
    panelPositions.results.top = 8;
    ElMessage.success("面板位置已重置");
}
// 面板宽度
const panelWidths = reactive({
    upload: 280,
    layers: 200,
    detect: 280,
    export: 250,
    results: 560,
});
// 拖拽状态
const draggingPanel = ref(null);
const dragOffset = ref({ x: 0, y: 0 });
const wrapRef = ref();
function startDrag(e, panelKey) {
    if (e.target.closest('.panel-body'))
        return;
    draggingPanel.value = panelKey;
    const panel = e.currentTarget.closest('.panel');
    if (!panel)
        return;
    const rect = panel.getBoundingClientRect();
    dragOffset.value = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
    };
    document.addEventListener('mousemove', onDrag);
    document.addEventListener('mouseup', stopDrag);
}
function onDrag(e) {
    if (!draggingPanel.value || !wrapRef.value)
        return;
    const wrapRect = wrapRef.value.getBoundingClientRect();
    const w = panelWidths[draggingPanel.value] || 280;
    let newLeft = e.clientX - wrapRect.left - dragOffset.value.x;
    let newTop = e.clientY - wrapRect.top - dragOffset.value.y;
    newLeft = Math.max(0, Math.min(newLeft, wrapRect.width - w - 8));
    newTop = Math.max(0, Math.min(newTop, wrapRect.height - 44 - 8));
    panelPositions[draggingPanel.value].left = newLeft;
    panelPositions[draggingPanel.value].top = newTop;
}
function stopDrag() {
    draggingPanel.value = null;
    document.removeEventListener('mousemove', onDrag);
    document.removeEventListener('mouseup', stopDrag);
}
const uploadExpanded = ref(true);
const layersExpanded = ref(true);
const detectExpanded = ref(true);
const exportPanelExpanded = ref(true);
const resultsExpanded = ref(true);
const uploadingCat = ref("");
const isUploading = computed(() => uploadingCat.value !== "");
const layers = reactive([]);
const categoryCounters = reactive({});
const categoryFiles = reactive({});
const availableResults = reactive([]);
const resultLayerMap = new Map();
const resultLoading = ref(new Set());
const analysisRunning = ref(false);
const manualSource = ref("");
const manualTarget = ref("");
const manualAlgorithm = ref("intersection");
const bufferDistance = ref(1000);
const fullCrossRunning = ref(false);
const exportingReport = ref(false);
const exportHistory = reactive([]);
const resultBatches = reactive({});
const unbatchedResults = computed(() => availableResults.filter(f => !Object.values(resultBatches).some(b => b.filenames.includes(f.filename))));
const sortedBatches = computed(() => Object.values(resultBatches).sort((a, b) => b.time > a.time ? -1 : 1));
const resultFileMap = computed(() => {
    const m = {};
    for (const f of availableResults)
        m[f.filename] = f;
    return m;
});
const expandedStats = ref("");
const expandedExport = ref("");
const areaStats = reactive({});
const areaStatsLoading = ref("");
const areaStatsError = reactive({});
// 切换算法时清空不合适的值
watch(() => manualAlgorithm.value, (algo) => {
    if (algo === 'buffer') {
        manualTarget.value = ""; // buffer 不需要目标图层
    }
    if ((algo === 'intersection' || algo === 'clip' || algo === 'union' || algo === 'dissolve' || algo === 'spatial_join' || algo === 'buffer_intersection') && !manualTarget.value) {
        // 如果切换回需要双图层的算法，且目标为空，尝试自动选择
        const targets = availableTargetsForAnalysis.value;
        if (targets.length > 0)
            manualTarget.value = targets[0].key;
    }
});
// 是否可以执行分析
const canRunAnalysis = computed(() => {
    if (!manualSource.value)
        return false;
    const twoLayerAlgos = ['intersection', 'clip', 'union', 'dissolve', 'spatial_join', 'buffer_intersection'];
    if (twoLayerAlgos.includes(manualAlgorithm.value) && !manualTarget.value)
        return false;
    return true;
});
const chatExpanded = ref(false);
const chatInput = ref("");
const chatMessages = reactive([]);
const categoryFilePaths = reactive({});
const workflow = useWorkflowState();
const reassignType = ref("");
const checkedChoices = ref([]);
let map;
let resultPollTimer = null;
let aiTimer = null;
let aiTimerLoadingIdx = -1;
function startAITimer(baseMsg, loadingIdx) {
    stopAITimer();
    aiTimerLoadingIdx = loadingIdx;
    let elapsed = 0;
    chatMessages[loadingIdx] = { role: "assistant", content: `${baseMsg} (${elapsed}s)` };
    aiTimer = window.setInterval(() => {
        elapsed++;
        if (elapsed <= 300) {
            chatMessages[loadingIdx] = { role: "assistant", content: `${baseMsg} (${elapsed}s)` };
        }
        else {
            stopAITimer();
        }
    }, 1000);
}
function stopAITimer() {
    if (aiTimer !== null) {
        clearInterval(aiTimer);
        aiTimer = null;
        aiTimerLoadingIdx = -1;
    }
}
function getCatColor(key) { return categories.find(c => c.key === key)?.color || "#999"; }
function getCatLabel(key) { return categories.find(c => c.key === key)?.label || key; }
function formatSize(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function pushChatMsg(role, content) {
    chatMessages.push({ role, content });
    nextTick(() => {
        chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    });
}
const availableForAnalysis = computed(() => {
    return [...layers].map(l => ({ key: `${l.category}::${l.filename}`, label: `${getCatLabel(l.category)} - ${l.filename}` }));
});
// 目标图层列表：排除已选的源图层，且仅在非 buffer 算法时显示
const availableTargetsForAnalysis = computed(() => {
    return availableForAnalysis.value.filter(f => f.key !== manualSource.value);
});
function initMap() {
    if (!mapRef.value)
        return;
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
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
}
function switchBasemap(value) {
    if (!map)
        return;
    basemap.value = value;
    const src = map.getSource("amap-basemap");
    if (src)
        src.setTiles([BASEMAP_TILES[value]]);
}
function fitGeoJsonBounds(geojson) {
    if (!geojson.features?.length)
        return;
    const bounds = new maplibregl.LngLatBounds();
    geojson.features.forEach((f) => {
        const coords = f.geometry?.coordinates;
        if (!coords)
            return;
        let flat = [];
        if (f.geometry.type === "Polygon")
            flat = coords[0];
        else if (f.geometry.type === "MultiPolygon") {
            for (const poly of coords) {
                if (poly?.[0])
                    poly[0].forEach((c) => bounds.extend(c));
            }
            return;
        }
        else if (f.geometry.type === "LineString")
            flat = coords;
        else if (f.geometry.type === "Point")
            flat = [coords];
        if (flat)
            flat.forEach((c) => bounds.extend(c));
    });
    if (!bounds.isEmpty())
        map.fitBounds(bounds, { padding: 40, maxZoom: 12 });
}
function ensureMap() {
    if (!map)
        throw new Error("地图未初始化");
    return map;
}
async function refreshCategoryPaths() {
    // 保留现有 layers 的映射关系 (key -> layerId)
    const existingLayerMap = new Map();
    for (const l of layers) {
        existingLayerMap.set(`${l.category}::${l.filename}`, l.id);
    }
    for (const cat of categories) {
        try {
            const res = await shpApi.listComplete(cat.key);
            const files = res.data.complete_shp_files || [];
            if (files.length > 0) {
                categoryFilePaths[cat.key] = files.map((f) => f.file_path);
                categoryCounters[cat.key] = files.length;
                // 重建 categoryFiles 并尝试复用已有 layerId
                const existingFiles = categoryFiles[cat.key] || [];
                categoryFiles[cat.key] = files.map((f) => {
                    const existing = existingFiles.find((e) => e.shpName.toLowerCase() === f.filename.toLowerCase());
                    return {
                        shpName: f.filename,
                        fileCount: 1,
                        layerId: existing?.layerId || existingLayerMap.get(`${cat.key}::${f.filename}`) || "",
                    };
                });
                // 页面刷新后，需要将后端存在的文件重新加载到地图和 layers 数组
                for (const f of files) {
                    const layerKey = `${cat.key}::${f.filename}`;
                    // 检查该分类文件是否已存在于 layers 中
                    if (!layers.find(l => l.category === cat.key && l.filename === f.filename)) {
                        try {
                            const layer = await loadGeoJsonToMap(f.filename, cat.key, cat.color, f.filename);
                            // 重要：将图层添加到 layers 数组，这样"图层管理"和"自定义分析"才能显示
                            layers.push(layer);
                            categoryFiles[cat.key]?.forEach(cf => {
                                if (cf.shpName === f.filename)
                                    cf.layerId = layer.id;
                            });
                        }
                        catch (err) {
                            console.error(`加载图层失败 ${cat.key}/${f.filename}:`, err);
                        }
                    }
                }
            }
            else {
                // 该分类没有文件时清理相关状态
                delete categoryFilePaths[cat.key];
                delete categoryCounters[cat.key];
                delete categoryFiles[cat.key];
            }
        }
        catch (err) {
            console.error("refreshCategoryPaths failed:", err?.message || err);
        }
    }
}
function toggleLayer(layer) {
    if (!map)
        return;
    const v = layer.visible ? "visible" : "none";
    if (map.getLayer(layer.fillId))
        map.setLayoutProperty(layer.fillId, "visibility", v);
    if (map.getLayer(layer.lineId))
        map.setLayoutProperty(layer.lineId, "visibility", v);
}
function removeLayer(layer) {
    if (!map)
        return;
    if (map.getLayer(layer.fillId))
        map.removeLayer(layer.fillId);
    if (map.getLayer(layer.lineId))
        map.removeLayer(layer.lineId);
    if (map.getSource(layer.sourceId))
        map.removeSource(layer.sourceId);
    const idx = layers.findIndex((l) => l.id === layer.id);
    if (idx >= 0)
        layers.splice(idx, 1);
    // 同步清理 categoryFiles 中对应的记录
    const catFiles = categoryFiles[layer.category];
    if (catFiles) {
        const fileIdx = catFiles.findIndex((f) => f.layerId === layer.id);
        if (fileIdx >= 0)
            catFiles.splice(fileIdx, 1);
        if (catFiles.length === 0) {
            delete categoryFiles[layer.category];
            delete categoryCounters[layer.category];
            delete categoryFilePaths[layer.category];
        }
        else {
            categoryCounters[layer.category] = catFiles.length;
        }
    }
}
function zoomToLayer(layer) {
    if (!map)
        return;
    const source = map.getSource(layer.sourceId);
    if (!source) {
        ElMessage.warning("图层数据未找到");
        return;
    }
    const data = source._data || map.style.sourceCaches?.[layer.sourceId]?._source?.data;
    if (!data?.features?.length) {
        ElMessage.warning("无法定位");
        return;
    }
    fitGeoJsonBounds(data);
}
async function zoomToResult(filename) {
    if (!map)
        return;
    let rl = resultLayerMap.get(filename);
    // 如果未加载，先加载
    if (!rl) {
        const ok = await loadResultGeoJson(filename);
        if (!ok)
            return;
        rl = resultLayerMap.get(filename);
    }
    if (!rl) {
        ElMessage.warning("文件未加载失败");
        return;
    }
    // 从 source 中获取数据
    const source = map.getSource(rl.sourceId);
    const data = source?._data || map.style.sourceCaches?.[rl.sourceId]?._source?.data;
    if (!data?.features?.length) {
        ElMessage.warning("无法定位");
        return;
    }
    // 更新列表中的可见状态
    const file = availableResults.find(f => f.filename === filename);
    if (file) {
        file.loaded = true;
        file.visible = true;
    }
    fitGeoJsonBounds(data);
}
async function loadGeoJsonToMap(filename, category, color, displayName) {
    const m = ensureMap();
    const res = await shpApi.getGeoJson(filename, category);
    const geojson = res.data;
    const safeName = `${category}_${filename.replace(".shp", "").replace(/[^a-zA-Z0-9]/g, "_")}_${Date.now()}`;
    const sourceId = `src-${safeName}`;
    const fillId = `${sourceId}-fill`;
    const lineId = `${sourceId}-line`;
    if (m.getSource(sourceId))
        m.removeSource(sourceId);
    m.addSource(sourceId, { type: "geojson", data: geojson });
    m.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": color, "fill-opacity": 0.25 } });
    m.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": color, "line-width": 1.5 } });
    fitGeoJsonBounds(geojson);
    return {
        id: sourceId, name: displayName || filename, filename, category, color, visible: true,
        featureCount: geojson.features?.length || 0, sourceId, fillId, lineId,
    };
}
async function handleCategoryUpload(e, category) {
    const input = e.target;
    const files = input.files;
    if (!files || files.length === 0)
        return;
    const fileArray = Array.from(files);
    const shpFiles = fileArray.filter((f) => [".shp", ".shx", ".dbf", ".prj", ".sbn", ".sbx", ".xml", ".cpg"].some((ext) => f.name.toLowerCase().endsWith(ext)));
    const shpMainFiles = shpFiles.filter((f) => f.name.toLowerCase().endsWith(".shp"));
    if (shpMainFiles.length === 0) {
        ElMessage.warning("请至少包含一个.shp文件");
        input.value = "";
        return;
    }
    const shpFileName = shpMainFiles[0].name.toLowerCase();
    // 检测同名文件
    const existingFiles = categoryFiles[category] || [];
    const existingIndex = existingFiles.findIndex((f) => f.shpName.toLowerCase() === shpFileName);
    if (existingIndex >= 0) {
        const action = await ElMessageBox.confirm(`已存在同名文件 "${shpMainFiles[0].name}"，请选择操作：`, "文件已存在", {
            confirmButtonText: "覆盖",
            cancelButtonText: "取消",
            type: "warning",
            distinguishCancelAndClose: true,
        }).catch((e) => e);
        if (action !== "confirm") {
            input.value = "";
            return;
        }
        // 覆盖：删除旧图层
        const oldLayerId = existingFiles[existingIndex].layerId;
        const oldLayer = layers.find((l) => l.id === oldLayerId);
        if (oldLayer)
            removeLayer(oldLayer);
    }
    uploadingCat.value = category;
    try {
        const formData = new FormData();
        shpFiles.forEach((f) => formData.append("files", f));
        formData.append("category", category);
        const uploadRes = await shpApi.uploadMultiple(formData);
        // 覆盖时不用增加计数（因为旧记录已被删除替换）
        const isOverwrite = existingIndex >= 0;
        if (!isOverwrite) {
            if (!categoryCounters[category])
                categoryCounters[category] = 0;
            categoryCounters[category]++;
        }
        const num = categoryCounters[category];
        if (uploadRes.data?.warnings?.length > 0) {
            ElMessage.warning(`部分SHP文件缺少必需文件:\n${uploadRes.data.warnings.join('\n')}`);
        }
        else if (uploadRes.data?.success === false) {
            ElMessage.warning(`上传完成但存在问题:\n${uploadRes.data.message}`);
        }
        const catObj = categories.find((c) => c.key === category);
        let layer;
        if (catObj) {
            const displayName = `${catObj.label}-${num}`;
            layer = await loadGeoJsonToMap(shpMainFiles[0].name, category, catObj.color, displayName);
            layers.push(layer);
        }
        // 更新 categoryFiles
        if (!categoryFiles[category])
            categoryFiles[category] = [];
        if (existingIndex >= 0) {
            categoryFiles[category][existingIndex] = {
                shpName: shpMainFiles[0].name,
                fileCount: shpFiles.length,
                layerId: layer?.id || "",
            };
        }
        else {
            categoryFiles[category].push({
                shpName: shpMainFiles[0].name,
                fileCount: shpFiles.length,
                layerId: layer?.id || "",
            });
        }
        await refreshCategoryPaths();
        const uploadedCatKey = workflow.currentUploadType.value;
        if (uploadedCatKey && catObj && layer) {
            workflow.addUploadedCategory(uploadedCatKey, catObj.label, [{
                    shpName: shpMainFiles[0].name,
                    fileCount: shpFiles.length,
                }], layer.featureCount);
            pushChatMsg("system", `检测到用户上传了【${catObj.label}】数据：${shpMainFiles[0].name}（${layer.featureCount} 个斑块）`);
        }
    }
    catch (err) {
        ElMessage.error(err?.message || "上传失败");
        workflow.setError("UPLOAD_FAILED", { category: getCatLabel(category) });
    }
    finally {
        uploadingCat.value = "";
        input.value = "";
    }
}
function skipUploadType() {
    if (!workflow.currentUploadType.value)
        return;
    const skipped = getCatLabel(workflow.currentUploadType.value);
    const next = workflow.skipCurrentType();
    pushChatMsg("system", `用户跳过了【${skipped}】上传`);
    if (next) {
        pushChatMsg("system", `当前上传类型切换为【${getCatLabel(next)}】，请在面板中选择文件上传`);
        ElMessage.info(`已跳过，当前上传类型：${getCatLabel(next)}`);
    }
    else {
        ElMessage.info("所有类型已完成或已跳过");
        const msg = workflow.finalizeUpload();
        pushChatMsg("system", msg);
    }
}
function onReassignType(newType) {
    if (!newType || !workflow.currentUploadType.value)
        return;
    const oldLabel = getCatLabel(workflow.currentUploadType.value);
    workflow.changeCategory(workflow.currentUploadType.value, newType);
    pushChatMsg("system", `用户将上传类型从【${oldLabel}】修改为【${getCatLabel(newType)}】，请在面板中选择文件上传`);
    ElMessage.info(`已重新指定为：${getCatLabel(newType)}`);
    reassignType.value = "";
}
function finalizeUploadStep() {
    if (isUploading.value) {
        ElMessage.warning("还有文件正在上传中");
        return;
    }
    const guidanceMsg = workflow.finalizeUpload();
    pushChatMsg("system", "用户点击了【完成上传】");
    pushChatMsg("system", guidanceMsg);
    if (workflow.state.value === "ALL_UPLOADED" && workflow.canDoConflictDetect.value) {
        pushChatMsg("system", "数据已全部就绪。回复「分析」开始全交叉冲突检测，您也可以在冲突检测面板手动选择。");
    }
}
function uploadMoreData() {
    pushChatMsg("system", "用户请求继续上传数据");
    if (workflow.pendingTypes.value.length > 0) {
        workflow.transition("WAITING_UPLOAD");
        pushChatMsg("system", `当前上传类型：【${getCatLabel(workflow.currentUploadType.value)}】，请在面板中选择文件上传`);
    }
    else {
        workflow.transition("INTENT_PARSING");
        pushChatMsg("system", workflow.getGuidanceForCurrentState());
    }
}
async function runAISuggestedAnalysis() {
    const analysis = workflow.confirmedAnalysis.value;
    if (!analysis || !analysis.sourceKey || !analysis.targetKey) {
        ElMessage.warning("AI 建议不可用，请手动选择");
        return;
    }
    const srcKey = availableForAnalysis.value.find(f => f.key.startsWith(analysis.sourceKey));
    const tgtKey = availableTargetsForAnalysis.value.find(f => f.key.startsWith(analysis.targetKey));
    if (!srcKey) {
        ElMessage.warning("源图层数据未找到");
        return;
    }
    if (!tgtKey) {
        ElMessage.warning("目标图层数据未找到");
        return;
    }
    manualSource.value = srcKey.key;
    manualTarget.value = tgtKey.key;
    manualAlgorithm.value = analysis.algorithm || "intersection";
    await runManualAnalysis();
}
async function runSelectedAnalysis() {
    if (checkedChoices.value.length === 0)
        return;
    const allChoices = workflow.suggestAnalysisChoices();
    for (const label of checkedChoices.value) {
        const choice = allChoices.find(c => c.label === label);
        if (!choice || !choice.sourceKey || !choice.targetKey)
            continue;
        const srcKey = availableForAnalysis.value.find(f => f.key.startsWith(choice.sourceKey));
        const tgtKey = availableTargetsForAnalysis.value.find(f => f.key.startsWith(choice.targetKey));
        if (!srcKey || !tgtKey)
            continue;
        manualSource.value = srcKey.key;
        manualTarget.value = tgtKey.key;
        manualAlgorithm.value = choice.algorithm || "intersection";
        await runManualAnalysis();
    }
}
async function runManualAnalysis() {
    if (!canRunAnalysis.value) {
        ElMessage.warning("请选择源图层" + (manualAlgorithm.value !== 'buffer' ? "和目标图层" : ""));
        return;
    }
    analysisRunning.value = true;
    try {
        let path_a;
        let path_b;
        if (manualAlgorithm.value === "buffer") {
            // buffer 只需要源图层
            const [srcCat] = manualSource.value.split("::");
            const pairRes = await shpApi.resolvePair(srcCat, srcCat);
            path_a = pairRes.data.path_a;
        }
        else {
            // 双图层分析
            const [srcCat] = manualSource.value.split("::");
            const [tgtCat] = manualTarget.value.split("::");
            const pairRes = await shpApi.resolvePair(srcCat, tgtCat);
            path_a = pairRes.data.path_a;
            path_b = pairRes.data.path_b;
        }
        const params = { input_layer: path_a };
        if (manualAlgorithm.value === "buffer") {
            params.distance = bufferDistance.value;
        }
        else if (manualAlgorithm.value === "buffer_intersection") {
            params.overlay_layer = path_b;
            params.distance = bufferDistance.value;
        }
        else {
            params.overlay_layer = path_b;
        }
        await qgisApi.runSync({
            task_type: manualAlgorithm.value,
            parameters: params
        });
        ElMessage.success("分析完成");
        await pollResults();
    }
    catch {
        ElMessage.error("分析请求失败");
    }
    finally {
        analysisRunning.value = false;
    }
}
async function loadResultGeoJson(filename) {
    const m = ensureMap();
    try {
        const geoRes = await qgisApi.getResultGeoJson(filename);
        const geojson = geoRes.data;
        if (!geojson) {
            ElMessage.warning(`${filename} 无数据`);
            return false;
        }
        const sourceId = `result-${filename.replace(".geojson", "").replace(".shp", "").replace(/[^a-zA-Z0-9]/g, "_")}`;
        const fillId = `${sourceId}-fill`;
        const lineId = `${sourceId}-line`;
        if (m.getSource(sourceId))
            return true;
        m.addSource(sourceId, { type: "geojson", data: geojson });
        m.addLayer({ id: fillId, type: "fill", source: sourceId, paint: { "fill-color": "#ff8c00", "fill-opacity": 0.3 } });
        m.addLayer({ id: lineId, type: "line", source: sourceId, paint: { "line-color": "#ff8c00", "line-width": 2 } });
        resultLayerMap.set(filename, { filename, sourceId, fillId, lineId });
        const file = availableResults.find((f) => f.filename === filename);
        if (file) {
            file.loaded = true;
            file.visible = true;
            file.featureCount = geojson.features?.length || 0;
        }
        return true;
    }
    catch (err) {
        ElMessage.error(err?.response?.data?.detail || `加载 ${filename} 失败`);
        return false;
    }
}
async function toggleResultFile(file, on) {
    if (!map)
        return;
    if (on && !resultLayerMap.has(file.filename)) {
        resultLoading.value.add(file.filename);
        const ok = await loadResultGeoJson(file.filename);
        resultLoading.value.delete(file.filename);
        if (!ok)
            return;
    }
    const rl = resultLayerMap.get(file.filename);
    if (rl) {
        const v = on ? "visible" : "none";
        if (map.getLayer(rl.fillId))
            map.setLayoutProperty(rl.fillId, "visibility", v);
        if (map.getLayer(rl.lineId))
            map.setLayoutProperty(rl.lineId, "visibility", v);
        file.visible = on;
    }
}
async function pollResults() {
    try {
        const res = await qgisApi.getResults();
        const results = Array.isArray(res.data) ? res.data : (res.data.files || res.data.results || []);
        if (!Array.isArray(results))
            return;
        const oldVisible = new Map();
        for (const r of availableResults)
            oldVisible.set(r.filename, r.visible);
        const updatedFiles = results.map((r) => ({
            filename: r.filename,
            size: r.size || 0,
            modifiedTime: r.modified_time || "",
            loaded: resultLayerMap.has(r.filename),
            visible: resultLayerMap.has(r.filename) ? (oldVisible.get(r.filename) ?? false) : false,
            featureCount: undefined,
        }));
        for (const file of updatedFiles) {
            if (file.loaded) {
                const rl = resultLayerMap.get(file.filename);
                if (rl && map) {
                    const source = map.getSource(rl.sourceId);
                    const data = source?._data || map.style.sourceCaches?.[rl.sourceId]?._source?.data;
                    if (data?.features)
                        file.featureCount = data.features.length;
                }
            }
        }
        availableResults.splice(0, availableResults.length, ...updatedFiles);
        availableResults.sort((a, b) => b.modifiedTime > a.modifiedTime ? -1 : 1);
    }
    catch (err) {
        console.error("刷新结果列表失败:", err?.message || err);
    }
}
function refreshResults() { pollResults(); ElMessage.success("已刷新"); }
function removeResultFile(filename) {
    const rl = resultLayerMap.get(filename);
    if (map && rl) {
        if (map.getLayer(rl.fillId))
            map.removeLayer(rl.fillId);
        if (map.getLayer(rl.lineId))
            map.removeLayer(rl.lineId);
        if (map.getSource(rl.sourceId))
            map.removeSource(rl.sourceId);
    }
    resultLayerMap.delete(filename);
    const idx = availableResults.findIndex((f) => f.filename === filename);
    if (idx >= 0)
        availableResults.splice(idx, 1);
}
async function clearAnalysisResults() {
    try {
        await qgisApi.clearResults();
    }
    catch (err) {
        ElMessage.warning("后端清理失败，前端已清理");
    }
    if (map) {
        for (const [, rl] of resultLayerMap) {
            if (map.getLayer(rl.fillId))
                map.removeLayer(rl.fillId);
            if (map.getLayer(rl.lineId))
                map.removeLayer(rl.lineId);
            if (map.getSource(rl.sourceId))
                map.removeSource(rl.sourceId);
        }
    }
    resultLayerMap.clear();
    resultLoading.value.clear();
    availableResults.splice(0);
    for (const k of Object.keys(resultBatches))
        delete resultBatches[k];
    expandedStats.value = "";
    for (const k of Object.keys(areaStats))
        delete areaStats[k];
    for (const k of Object.keys(areaStatsError))
        delete areaStatsError[k];
}
async function clearAllUploads() {
    try {
        await ElMessageBox.confirm("将删除所有已上传数据！此操作不可撤销，确定继续？", "警告", { confirmButtonText: "确定", cancelButtonText: "取消", type: "warning" });
    }
    catch {
        return;
    }
    for (const l of [...layers])
        removeLayer(l);
    await clearAnalysisResults();
    try {
        await shpApi.clearAll();
        for (const k of Object.keys(categoryFilePaths))
            delete categoryFilePaths[k];
        for (const k of Object.keys(categoryCounters))
            delete categoryCounters[k];
        for (const k of Object.keys(categoryFiles))
            delete categoryFiles[k];
        workflow.reset();
        pushChatMsg("system", workflow.getGuidanceForCurrentState());
        ElMessage.success("已清除所有上传内容");
    }
    catch {
        ElMessage.warning("后端清理失败，前端已清理");
        workflow.reset();
        pushChatMsg("system", workflow.getGuidanceForCurrentState());
    }
}
async function toggleAreaStats(filename) {
    if (expandedStats.value === filename) {
        expandedStats.value = "";
        return;
    }
    expandedStats.value = filename;
    if (areaStats[filename])
        return;
    areaStatsLoading.value = filename;
    try {
        const res = await qgisApi.getAreaStats(filename);
        if (res.data.success) {
            areaStats[filename] = res.data.statistics;
            delete areaStatsError[filename];
        }
    }
    catch (err) {
        areaStatsError[filename] = err?.response?.data?.detail || "面积统计失败";
    }
    finally {
        areaStatsLoading.value = "";
    }
}
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
async function downloadResult(filename, format) {
    try {
        if (format === "geojson") {
            const res = await qgisApi.exportGeoJson(filename);
            const blob = res.data instanceof Blob ? res.data : new Blob([res.data]);
            const outName = filename.replace(".shp", ".geojson");
            triggerDownload(blob, outName);
        }
        else {
            const res = await qgisApi.downloadResult(filename);
            const blob = res.data instanceof Blob ? res.data : new Blob([res.data]);
            triggerDownload(blob, filename);
        }
    }
    catch {
        ElMessage.error(`下载 ${filename} 失败`);
    }
}
async function runFullCrossDetect() {
    if (fullCrossRunning.value || analysisRunning.value)
        return;
    fullCrossRunning.value = true;
    chatExpanded.value = true;
    await nextTick();
    chatMessages.push({ role: "user", content: "执行全交叉冲突分析..." });
    const loadingIdx = chatMessages.length;
    chatMessages.push({ role: "assistant", content: "正在对所有已上传分类执行两两相交分析，请稍候..." });
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    try {
        const res = await qgisApi.runFullCrossDetect();
        const data = res.data;
        const parts = [];
        parts.push(`全交叉分析完成：共 ${data.total_categories} 类数据，${data.total_pairs} 组配对`);
        const filenames = [];
        for (const r of data.results) {
            if (r.output_filename)
                filenames.push(r.output_filename);
            if (r.status === "conflict") {
                parts.push(`  [冲突] ${r.pair_name}: ${r.conflict_count} 个重叠斑块 (${r.conflict_area_hectare?.toFixed(2)} ha / ${r.conflict_area_mu?.toLocaleString()} 亩)`);
            }
            else if (r.status === "ok") {
                parts.push(`  [无冲突] ${r.pair_name}`);
            }
            else {
                parts.push(`  [失败] ${r.pair_name}: ${r.reason}`);
            }
        }
        if (data.conflicts_found === 0) {
            parts.push("\n所有配对均未发现空间重叠，数据无冲突。");
        }
        chatMessages[loadingIdx] = { role: "assistant", content: parts.join("\n") };
        const now = new Date();
        resultBatches[data.batch_id] = {
            batchId: data.batch_id,
            time: now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
            label: "全交叉分析",
            type: "full_cross",
            filenames,
            expanded: true,
        };
        resultsExpanded.value = true;
        await pollResults();
        pushChatMsg("system", "回复\"解析\"让 AI 为您解读本批全部分析结果，或回复\"导出\"生成完整报告。");
    }
    catch (err) {
        chatMessages[loadingIdx] = { role: "assistant", content: `全交叉分析失败: ${err?.response?.data?.detail || err?.message || "未知错误"}` };
    }
    finally {
        fullCrossRunning.value = false;
    }
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
}
async function interpretBatch(batch) {
    chatExpanded.value = true;
    await nextTick();
    chatMessages.push({ role: "user", content: `请解读这批全交叉分析结果（${batch.filenames.length} 个文件）` });
    const loadingIdx = chatMessages.length;
    chatMessages.push({ role: "assistant", content: "正在加载空间数据..." });
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    const summaries = [];
    for (const filename of batch.filenames) {
        try {
            const geoRes = await qgisApi.getResultGeoJson(filename);
            const geojson = geoRes.data;
            if (geojson) {
                summaries.push(`--- ${filename} ---\n${extractSpatialSummary(geojson)}`);
                const f = resultFileMap.value[filename];
                if (f) {
                    f.featureCount = geojson.features?.length || 0;
                    f.loaded = true;
                }
            }
        }
        catch {
            summaries.push(`--- ${filename} ---\n无法加载`);
        }
    }
    chatMessages[loadingIdx] = { role: "assistant", content: "空间数据加载完成，AI 正在分析... (0s)" };
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    startAITimer("AI 正在分析中", loadingIdx);
    try {
        const context = `批次分析结果（共 ${batch.filenames.length} 个文件）:\n${summaries.join("\n\n")}`;
        const res = await aiApi.chat("请综合解读这批全交叉冲突检测结果，列出所有冲突对、各自的重叠面积和斑块数，并给出整体评估和建议", context);
        stopAITimer();
        chatMessages[loadingIdx] = { role: "assistant", content: res.data.reply };
    }
    catch (err) {
        stopAITimer();
        const detail = err?.code === "ECONNABORTED" ? "请求超时（130秒），模型推理耗时过长" : (err?.response?.data?.detail || err?.message || "未知错误");
        chatMessages[loadingIdx] = { role: "assistant", content: `解读失败：${detail}` };
    }
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
}
function removeBatch(batch) {
    for (const filename of batch.filenames) {
        removeResultFile(filename);
    }
    delete resultBatches[batch.batchId];
}
function extractSpatialSummary(geojson) {
    const features = geojson?.features;
    if (!features || features.length === 0)
        return "该结果文件不包含任何空间要素（分析结果为空，未产生重叠或有效区域）";
    const parts = [];
    parts.push(`要素总数: ${features.length}`);
    const geomTypes = new Set();
    for (const f of features) {
        if (f.geometry?.type)
            geomTypes.add(f.geometry.type);
    }
    parts.push(`几何类型: ${[...geomTypes].join(', ')}`);
    const polyFeatures = features.filter((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon');
    if (polyFeatures.length > 0) {
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const f of polyFeatures) {
            const coords = f.geometry?.coordinates;
            if (!coords)
                continue;
            const findCoords = (arr) => {
                if (Array.isArray(arr[0]) && typeof arr[0][0] === 'number')
                    return [arr];
                return arr.flatMap(findCoords);
            };
            try {
                for (const [lon, lat] of findCoords(coords)) {
                    if (lon < minLon)
                        minLon = lon;
                    if (lon > maxLon)
                        maxLon = lon;
                    if (lat < minLat)
                        minLat = lat;
                    if (lat > maxLat)
                        maxLat = lat;
                }
            }
            catch { }
        }
        if (isFinite(minLon))
            parts.push(`多边形空间范围: 经度 ${minLon.toFixed(4)}~${maxLon.toFixed(4)}, 纬度 ${minLat.toFixed(4)}~${maxLat.toFixed(4)}`);
    }
    const first = features[0];
    if (first?.properties) {
        const keys = Object.keys(first.properties).filter((k) => k !== 'id' && k !== 'index').slice(0, 8);
        if (keys.length > 0)
            parts.push(`属性字段: ${keys.map(k => `${k}=${first.properties[k]}`).join(', ')}`);
    }
    return parts.join('\n');
}
function buildAnalysisContext() {
    const parts = [];
    for (const f of availableResults) {
        if (f.loaded) {
            let detail = "";
            const rl = resultLayerMap.get(f.filename);
            if (rl && map) {
                const rawData = map.style.sourceCaches?.[rl.sourceId]?._source?.data;
                if (rawData?.features) {
                    detail = `, ${rawData.features.length} 要素`;
                    const types = new Set(rawData.features.map((f) => f.geometry?.type).filter(Boolean));
                    if (types.size > 0)
                        detail += `, 类型: ${[...types].join(' ')}`;
                }
            }
            parts.push(`结果文件 ${f.filename}${detail || `, ${f.featureCount || '?'} 要素`}`);
        }
    }
    return parts.join('\n');
}
async function sendChat() {
    const msg = chatInput.value.trim();
    if (!msg)
        return;
    chatInput.value = "";
    chatMessages.push({ role: "user", content: msg });
    if (workflow.state.value === "INTENT_PARSING") {
        const matchedTypes = workflow.parseIntent(msg);
        if (matchedTypes.length === 0) {
            pushChatMsg("system", "未能识别您提到的数据类型，请明确说明要分析的三区三线类型。");
            return;
        }
        const guidanceMsg = workflow.startUploadFlow(matchedTypes);
        pushChatMsg("system", guidanceMsg);
        return;
    }
    const lower = msg.toLowerCase();
    if (lower.includes("分析") || lower.includes("全交叉") || lower.includes("检测") || lower === "go" || lower === "run") {
        if (workflow.state.value === "ALL_UPLOADED" && workflow.canDoConflictDetect.value) {
            pushChatMsg("system", "收到，正在执行全交叉分析...");
            await runFullCrossDetect();
            return;
        }
    }
    if (lower.includes("导出") || lower.includes("报告") || lower.includes("export")) {
        if (availableResults.length > 0) {
            pushChatMsg("system", "收到，正在生成分析报告...");
            await exportAnalysisReport();
            return;
        }
        pushChatMsg("system", "暂无分析结果，请先执行分析后再导出报告。");
        return;
    }
    if (lower.includes("清除") || lower.includes("删除") || lower.includes("reset") || lower.includes("重新") || lower.includes("重来")) {
        await clearAllUploads();
        return;
    }
    if (lower.includes("解析") || lower.includes("解读")) {
        const latestBatch = sortedBatches.value[0];
        if (latestBatch) {
            pushChatMsg("system", `收到，正在解析最近一批「${latestBatch.label}」结果...`);
            await interpretBatch(latestBatch);
            return;
        }
    }
    const loadingIdx = chatMessages.length;
    chatMessages.push({ role: "assistant", content: "正在分析... (0s)" });
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    startAITimer("AI 正在分析中", loadingIdx);
    try {
        const context = buildAnalysisContext();
        const res = await aiApi.chat(msg, context);
        stopAITimer();
        chatMessages[loadingIdx] = { role: "assistant", content: res.data.reply };
    }
    catch (err) {
        stopAITimer();
        const detail = err?.code === "ECONNABORTED" ? "请求超时（130秒），LM Studio 模型响应过慢" : (err?.response?.data?.detail || err?.message || "未知错误");
        chatMessages[loadingIdx] = { role: "assistant", content: `分析服务暂不可用：${detail}` };
    }
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
}
async function sendAnalysisSummary() {
    const context = buildAnalysisContext();
    if (!context) {
        ElMessage.warning("暂无分析结果");
        return;
    }
    chatInput.value = "请总结当前的冲突检测结果，指出主要问题和建议";
    await sendChat();
}
async function exportAnalysisReport() {
    if (availableResults.length === 0) {
        ElMessage.warning("暂无分析结果");
        return;
    }
    exportingReport.value = true;
    try {
        const filenames = availableResults.map(f => f.filename);
        const uploadFilenames = Object.values(workflow.uploadedCategories).flatMap(c => c.filenames);
        const reportRes = await qgisApi.generateReport({
            result_files: filenames,
            source_categories: workflow.uploadedLabels.value,
            data_filenames: uploadFilenames,
        });
        const reportJson = reportRes.data.report;
        const exportRes = await qgisApi.exportReport({
            report_name: `${workflow.uploadedLabels.value.join('×') || '面积统计'}_冲突分析`,
            result_files: filenames,
            report_json: reportJson,
        });
        ElMessage.success(`报告已导出: ${exportRes.data.export_path}`);
        await fetchExportHistory();
        chatExpanded.value = true;
        pushChatMsg("system", `报告已导出到: ${exportRes.data.files.join(', ')}`);
    }
    catch (err) {
        ElMessage.error(err?.response?.data?.detail || "报告生成失败");
    }
    finally {
        exportingReport.value = false;
    }
}
async function fetchExportHistory() {
    try {
        const res = await qgisApi.getExportHistory();
        exportHistory.splice(0, exportHistory.length);
        for (const item of res.data.history || []) {
            exportHistory.push(item);
        }
    }
    catch (err) {
        console.error("fetchExportHistory failed:", err?.message || err);
    }
}
async function downloadExportZip(date, reportName) {
    try {
        const res = await qgisApi.downloadExport(date, reportName);
        const blob = res.data instanceof Blob ? res.data : new Blob([res.data]);
        triggerDownload(blob, `${reportName}.zip`);
    }
    catch {
        ElMessage.error("下载导出文件失败");
    }
}
function downloadExportFile(date, reportName, filename) {
    const url = `/api/v1/qgis/export-download-file?date=${encodeURIComponent(date)}&report_name=${encodeURIComponent(reportName)}&filename=${encodeURIComponent(filename)}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}
async function interpretResult(file) {
    chatExpanded.value = true;
    await nextTick();
    const filename = file.filename.toLowerCase();
    let question = "";
    if (filename.includes("buffer") && filename.includes("intersection")) {
        question = `请解读缓冲叠加分析结果 "${file.filename}"，分析缓冲范围内的用地构成特征和潜在冲突`;
    }
    else if (filename.includes("buffer")) {
        question = `请解读缓冲区分析结果 "${file.filename}"，说明缓冲范围的特征和覆盖情况`;
    }
    else if (filename.includes("intersection")) {
        question = `请解读相交分析结果 "${file.filename}"，指出两个图层的重叠区域及冲突情况`;
    }
    else if (filename.includes("clip")) {
        question = `请解读裁剪分析结果 "${file.filename}"，说明裁剪后的区域特征`;
    }
    else if (filename.includes("union")) {
        question = `请解读合并分析结果 "${file.filename}"，说明合并后的区域构成`;
    }
    else if (filename.includes("dissolve")) {
        question = `请解读融合分析结果 "${file.filename}"，说明融合后的要素特征`;
    }
    else if (filename.includes("spatial_join")) {
        question = `请解读空间连接结果 "${file.filename}"，说明空间关系匹配情况`;
    }
    else {
        question = `请解读分析结果 "${file.filename}"，说明其主要内容和意义`;
    }
    chatMessages.push({ role: "user", content: question });
    const loadingIdx = chatMessages.length;
    chatMessages.push({ role: "assistant", content: "正在加载空间数据..." });
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    let spatialSummary = "";
    try {
        const geoRes = await qgisApi.getResultGeoJson(file.filename);
        const geojson = geoRes.data;
        if (geojson) {
            spatialSummary = extractSpatialSummary(geojson);
            file.featureCount = geojson.features?.length || 0;
            file.loaded = true;
        }
        else {
            spatialSummary = "该结果文件无法读取空间数据";
        }
    }
    catch {
        spatialSummary = "空间数据加载失败，可能文件已被删除或格式不正确";
    }
    chatMessages[loadingIdx] = { role: "assistant", content: "空间数据加载完成，AI模型(qwen/qwen3.5-9b)正在分析... (0s)" };
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
    startAITimer("空间数据加载完成，AI模型(qwen/qwen3.5-9b)正在分析中", loadingIdx);
    try {
        const context = [
            `结果文件: ${file.filename}`,
            `文件大小: ${formatSize(file.size)}`,
            spatialSummary,
        ].join('\n');
        const res = await aiApi.chat(question, context);
        stopAITimer();
        chatMessages[loadingIdx] = { role: "assistant", content: res.data.reply };
    }
    catch (err) {
        stopAITimer();
        const detail = err?.code === "ECONNABORTED" ? "请求超时（130秒），模型推理耗时过长，可尝试简化问题" : (err?.response?.data?.detail || err?.message || "未知错误");
        chatMessages[loadingIdx] = { role: "assistant", content: `解读失败：${detail}` };
    }
    await nextTick();
    chatMsgsRef.value?.scrollTo(0, chatMsgsRef.value.scrollHeight);
}
onMounted(async () => {
    initMap();
    await refreshCategoryPaths();
    const loadedCats = [];
    for (const cat of categories) {
        const files = categoryFiles[cat.key];
        if (files && files.length > 0) {
            const totalFeatures = layers
                .filter(l => l.category === cat.key)
                .reduce((sum, l) => sum + l.featureCount, 0);
            loadedCats.push({
                key: cat.key,
                label: cat.label,
                featureCount: totalFeatures,
                fileCount: files.length,
            });
            workflow.addUploadedCategory(cat.key, cat.label, files.map(f => ({ shpName: f.shpName, fileCount: f.fileCount })), totalFeatures);
        }
    }
    if (loadedCats.length > 0) {
        chatExpanded.value = true;
        const summary = loadedCats.map(c => `${c.label}（${c.featureCount}个斑块，${c.fileCount}个文件）`).join("、");
        pushChatMsg("system", `检测到已上传数据：${summary}，共 ${loadedCats.length} 类数据`);
        workflow.transition("ALL_UPLOADED");
    }
    else {
        chatExpanded.value = true;
        pushChatMsg("system", workflow.getGuidanceForCurrentState());
    }
    fetchExportHistory();
    resultPollTimer = window.setInterval(pollResults, 30000);
    pollResults();
});
onUnmounted(() => {
    if (resultPollTimer)
        clearInterval(resultPollTimer);
    stopAITimer();
    map?.remove();
});
debugger; /* PartiallyEnd: #3632/scriptSetup.vue */
const __VLS_ctx = {};
let __VLS_components;
let __VLS_directives;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['form-row']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-header']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg-text']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg-text']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg-text']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-input']} */ ;
/** @type {__VLS_StyleScopedClasses['result-item-wrap']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-header']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-header']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
// CSS variable injection 
// CSS variable injection end 
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "sanqu-wrap" },
    ref: "wrapRef",
});
/** @type {typeof __VLS_ctx.wrapRef} */ ;
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "center" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ref: "mapRef",
    ...{ class: "map" },
});
/** @type {typeof __VLS_ctx.mapRef} */ ;
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "basemap-switch" },
});
const __VLS_0 = {}.ElRadioGroup;
/** @type {[typeof __VLS_components.ElRadioGroup, typeof __VLS_components.elRadioGroup, typeof __VLS_components.ElRadioGroup, typeof __VLS_components.elRadioGroup, ]} */ ;
// @ts-ignore
const __VLS_1 = __VLS_asFunctionalComponent(__VLS_0, new __VLS_0({
    ...{ 'onChange': {} },
    modelValue: (__VLS_ctx.basemap),
    size: "small",
}));
const __VLS_2 = __VLS_1({
    ...{ 'onChange': {} },
    modelValue: (__VLS_ctx.basemap),
    size: "small",
}, ...__VLS_functionalComponentArgsRest(__VLS_1));
let __VLS_4;
let __VLS_5;
let __VLS_6;
const __VLS_7 = {
    onChange: (__VLS_ctx.switchBasemap)
};
__VLS_3.slots.default;
const __VLS_8 = {}.ElRadioButton;
/** @type {[typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, ]} */ ;
// @ts-ignore
const __VLS_9 = __VLS_asFunctionalComponent(__VLS_8, new __VLS_8({
    value: "street",
}));
const __VLS_10 = __VLS_9({
    value: "street",
}, ...__VLS_functionalComponentArgsRest(__VLS_9));
__VLS_11.slots.default;
var __VLS_11;
const __VLS_12 = {}.ElRadioButton;
/** @type {[typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, ]} */ ;
// @ts-ignore
const __VLS_13 = __VLS_asFunctionalComponent(__VLS_12, new __VLS_12({
    value: "satellite",
}));
const __VLS_14 = __VLS_13({
    value: "satellite",
}, ...__VLS_functionalComponentArgsRest(__VLS_13));
__VLS_15.slots.default;
var __VLS_15;
const __VLS_16 = {}.ElRadioButton;
/** @type {[typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, typeof __VLS_components.ElRadioButton, typeof __VLS_components.elRadioButton, ]} */ ;
// @ts-ignore
const __VLS_17 = __VLS_asFunctionalComponent(__VLS_16, new __VLS_16({
    value: "topo",
}));
const __VLS_18 = __VLS_17({
    value: "topo",
}, ...__VLS_functionalComponentArgsRest(__VLS_17));
__VLS_19.slots.default;
var __VLS_19;
var __VLS_3;
const __VLS_20 = {}.ElButton;
/** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
// @ts-ignore
const __VLS_21 = __VLS_asFunctionalComponent(__VLS_20, new __VLS_20({
    ...{ 'onClick': {} },
    size: "small",
    text: true,
    type: "info",
    title: "重置面板位置",
    ...{ style: {} },
}));
const __VLS_22 = __VLS_21({
    ...{ 'onClick': {} },
    size: "small",
    text: true,
    type: "info",
    title: "重置面板位置",
    ...{ style: {} },
}, ...__VLS_functionalComponentArgsRest(__VLS_21));
let __VLS_24;
let __VLS_25;
let __VLS_26;
const __VLS_27 = {
    onClick: (__VLS_ctx.resetPanelPositions)
};
__VLS_23.slots.default;
var __VLS_23;
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "panel upload-panel" },
    ...{ class: ({ expanded: __VLS_ctx.uploadExpanded, dragging: __VLS_ctx.draggingPanel === 'upload' }) },
    ...{ style: ({ left: __VLS_ctx.panelPositions.upload.left + 'px', top: __VLS_ctx.panelPositions.upload.top + 'px' }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onMousedown: ((e) => __VLS_ctx.startDrag(e, 'upload')) },
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.uploadExpanded = !__VLS_ctx.uploadExpanded;
        } },
    ...{ class: "panel-header drag-handle" },
});
if (!__VLS_ctx.uploadExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
else {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
if (__VLS_ctx.uploadExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "panel-body" },
    });
    if (__VLS_ctx.workflow.state.value === 'INTENT_PARSING') {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "section-desc" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "upload-note" },
        });
    }
    else if (__VLS_ctx.workflow.state.value === 'WAITING_UPLOAD') {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "section-desc" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.strong, __VLS_intrinsicElements.strong)({});
        (__VLS_ctx.workflow.currentUploadType.value ? __VLS_ctx.getCatLabel(__VLS_ctx.workflow.currentUploadType.value) : '');
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "category-card current-upload-type" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "cat-header" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
            ...{ class: "cat-dot" },
            ...{ style: ({ background: __VLS_ctx.getCatColor(__VLS_ctx.workflow.currentUploadType.value) }) },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
            ...{ class: "cat-name" },
        });
        (__VLS_ctx.getCatLabel(__VLS_ctx.workflow.currentUploadType.value) || '未知类型');
        if (__VLS_ctx.categoryCounters[__VLS_ctx.workflow.currentUploadType.value]) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "cat-counter" },
            });
            (__VLS_ctx.categoryCounters[__VLS_ctx.workflow.currentUploadType.value]);
        }
        const __VLS_28 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_29 = __VLS_asFunctionalComponent(__VLS_28, new __VLS_28({
            size: "small",
            ...{ class: "upload-btn" },
            disabled: (__VLS_ctx.uploadingCat === __VLS_ctx.workflow.currentUploadType.value),
            loading: (__VLS_ctx.uploadingCat === __VLS_ctx.workflow.currentUploadType.value),
        }));
        const __VLS_30 = __VLS_29({
            size: "small",
            ...{ class: "upload-btn" },
            disabled: (__VLS_ctx.uploadingCat === __VLS_ctx.workflow.currentUploadType.value),
            loading: (__VLS_ctx.uploadingCat === __VLS_ctx.workflow.currentUploadType.value),
        }, ...__VLS_functionalComponentArgsRest(__VLS_29));
        __VLS_31.slots.default;
        __VLS_asFunctionalElement(__VLS_intrinsicElements.input)({
            ...{ onChange: ((e) => __VLS_ctx.handleCategoryUpload(e, __VLS_ctx.workflow.currentUploadType.value)) },
            type: "file",
            accept: ".shp,.shx,.dbf,.prj,.sbn,.sbx,.xml,.cpg",
            multiple: true,
            ...{ class: "file-input-overlay" },
        });
        var __VLS_31;
        if (__VLS_ctx.categoryFiles[__VLS_ctx.workflow.currentUploadType.value]?.length) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "cat-files" },
            });
            for (const [f, i] of __VLS_getVForSourceType((__VLS_ctx.categoryFiles[__VLS_ctx.workflow.currentUploadType.value]))) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    key: (i),
                    ...{ class: "cat-file-row" },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "cat-file-name" },
                });
                (f.shpName);
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "cat-file-count" },
                });
                (f.fileCount);
            }
        }
        if (__VLS_ctx.workflow.pendingTypes.value.length > 1) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "pending-types-section" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
                ...{ class: "pending-label" },
            });
            for (const [typeKey] of __VLS_getVForSourceType((__VLS_ctx.workflow.pendingTypes.value.filter(t => t !== __VLS_ctx.workflow.currentUploadType.value)))) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    key: (typeKey),
                    ...{ class: "pending-type-row" },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "cat-dot" },
                    ...{ style: ({ background: __VLS_ctx.getCatColor(typeKey) }) },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                (__VLS_ctx.getCatLabel(typeKey));
            }
        }
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "upload-actions" },
        });
        const __VLS_32 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_33 = __VLS_asFunctionalComponent(__VLS_32, new __VLS_32({
            ...{ 'onClick': {} },
            size: "small",
            text: true,
            type: "info",
        }));
        const __VLS_34 = __VLS_33({
            ...{ 'onClick': {} },
            size: "small",
            text: true,
            type: "info",
        }, ...__VLS_functionalComponentArgsRest(__VLS_33));
        let __VLS_36;
        let __VLS_37;
        let __VLS_38;
        const __VLS_39 = {
            onClick: (__VLS_ctx.skipUploadType)
        };
        __VLS_35.slots.default;
        var __VLS_35;
        const __VLS_40 = {}.ElSelect;
        /** @type {[typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, ]} */ ;
        // @ts-ignore
        const __VLS_41 = __VLS_asFunctionalComponent(__VLS_40, new __VLS_40({
            ...{ 'onChange': {} },
            modelValue: (__VLS_ctx.reassignType),
            size: "small",
            placeholder: "修改分类",
            ...{ style: {} },
            clearable: true,
        }));
        const __VLS_42 = __VLS_41({
            ...{ 'onChange': {} },
            modelValue: (__VLS_ctx.reassignType),
            size: "small",
            placeholder: "修改分类",
            ...{ style: {} },
            clearable: true,
        }, ...__VLS_functionalComponentArgsRest(__VLS_41));
        let __VLS_44;
        let __VLS_45;
        let __VLS_46;
        const __VLS_47 = {
            onChange: (__VLS_ctx.onReassignType)
        };
        __VLS_43.slots.default;
        for (const [cat] of __VLS_getVForSourceType((__VLS_ctx.categories))) {
            const __VLS_48 = {}.ElOption;
            /** @type {[typeof __VLS_components.ElOption, typeof __VLS_components.elOption, ]} */ ;
            // @ts-ignore
            const __VLS_49 = __VLS_asFunctionalComponent(__VLS_48, new __VLS_48({
                key: (cat.key),
                label: (cat.label),
                value: (cat.key),
            }));
            const __VLS_50 = __VLS_49({
                key: (cat.key),
                label: (cat.label),
                value: (cat.key),
            }, ...__VLS_functionalComponentArgsRest(__VLS_49));
        }
        var __VLS_43;
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "upload-note" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "panel-footer" },
        });
        const __VLS_52 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_53 = __VLS_asFunctionalComponent(__VLS_52, new __VLS_52({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }));
        const __VLS_54 = __VLS_53({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }, ...__VLS_functionalComponentArgsRest(__VLS_53));
        let __VLS_56;
        let __VLS_57;
        let __VLS_58;
        const __VLS_59 = {
            onClick: (__VLS_ctx.finalizeUploadStep)
        };
        __VLS_55.slots.default;
        var __VLS_55;
        const __VLS_60 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_61 = __VLS_asFunctionalComponent(__VLS_60, new __VLS_60({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }));
        const __VLS_62 = __VLS_61({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }, ...__VLS_functionalComponentArgsRest(__VLS_61));
        let __VLS_64;
        let __VLS_65;
        let __VLS_66;
        const __VLS_67 = {
            onClick: (__VLS_ctx.clearAllUploads)
        };
        __VLS_63.slots.default;
        var __VLS_63;
    }
    else if (__VLS_ctx.workflow.state.value === 'ALL_UPLOADED' || __VLS_ctx.workflow.state.value === 'DONE') {
        if (__VLS_ctx.workflow.uploadedCount.value === 0) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
                ...{ class: "section-desc" },
            });
        }
        else {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
                ...{ class: "section-desc" },
            });
            (__VLS_ctx.workflow.uploadedCount.value);
            for (const [cat] of __VLS_getVForSourceType((__VLS_ctx.categories))) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    key: (cat.key),
                    ...{ class: "category-card" },
                });
                __VLS_asFunctionalDirective(__VLS_directives.vShow)(null, { ...__VLS_directiveBindingRestFields, value: (__VLS_ctx.workflow.uploadedCategories[cat.key]) }, null, null);
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ class: "cat-header" },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "cat-dot" },
                    ...{ style: ({ background: cat.color }) },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "cat-name" },
                });
                (cat.label);
                if (__VLS_ctx.workflow.uploadedCategories[cat.key]) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                        ...{ class: "cat-counter" },
                    });
                    (__VLS_ctx.workflow.uploadedCategories[cat.key].totalFeatures);
                }
            }
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "upload-actions" },
            });
            const __VLS_68 = {}.ElButton;
            /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
            // @ts-ignore
            const __VLS_69 = __VLS_asFunctionalComponent(__VLS_68, new __VLS_68({
                ...{ 'onClick': {} },
                size: "small",
                type: "primary",
            }));
            const __VLS_70 = __VLS_69({
                ...{ 'onClick': {} },
                size: "small",
                type: "primary",
            }, ...__VLS_functionalComponentArgsRest(__VLS_69));
            let __VLS_72;
            let __VLS_73;
            let __VLS_74;
            const __VLS_75 = {
                onClick: (__VLS_ctx.uploadMoreData)
            };
            __VLS_71.slots.default;
            var __VLS_71;
            const __VLS_76 = {}.ElButton;
            /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
            // @ts-ignore
            const __VLS_77 = __VLS_asFunctionalComponent(__VLS_76, new __VLS_76({
                ...{ 'onClick': {} },
                size: "small",
                type: "danger",
                disabled: (__VLS_ctx.isUploading),
            }));
            const __VLS_78 = __VLS_77({
                ...{ 'onClick': {} },
                size: "small",
                type: "danger",
                disabled: (__VLS_ctx.isUploading),
            }, ...__VLS_functionalComponentArgsRest(__VLS_77));
            let __VLS_80;
            let __VLS_81;
            let __VLS_82;
            const __VLS_83 = {
                onClick: (__VLS_ctx.clearAllUploads)
            };
            __VLS_79.slots.default;
            var __VLS_79;
        }
    }
    else {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "section-desc" },
        });
    }
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "panel layers-panel" },
    ...{ class: ({ expanded: __VLS_ctx.layersExpanded, dragging: __VLS_ctx.draggingPanel === 'layers' }) },
    ...{ style: ({ left: __VLS_ctx.panelPositions.layers.left + 'px', top: __VLS_ctx.panelPositions.layers.top + 'px' }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onMousedown: ((e) => __VLS_ctx.startDrag(e, 'layers')) },
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.layersExpanded = !__VLS_ctx.layersExpanded;
        } },
    ...{ class: "panel-header drag-handle" },
});
if (!__VLS_ctx.layersExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
else {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
if (__VLS_ctx.layersExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "panel-body" },
    });
    if (__VLS_ctx.layers.length === 0) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "empty-hint" },
        });
    }
    for (const [layer] of __VLS_getVForSourceType((__VLS_ctx.layers))) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            key: (layer.id),
            ...{ class: "layer-item" },
        });
        const __VLS_84 = {}.ElSwitch;
        /** @type {[typeof __VLS_components.ElSwitch, typeof __VLS_components.elSwitch, ]} */ ;
        // @ts-ignore
        const __VLS_85 = __VLS_asFunctionalComponent(__VLS_84, new __VLS_84({
            ...{ 'onChange': {} },
            modelValue: (layer.visible),
            size: "small",
        }));
        const __VLS_86 = __VLS_85({
            ...{ 'onChange': {} },
            modelValue: (layer.visible),
            size: "small",
        }, ...__VLS_functionalComponentArgsRest(__VLS_85));
        let __VLS_88;
        let __VLS_89;
        let __VLS_90;
        const __VLS_91 = {
            onChange: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.toggleLayer(layer);
            }
        };
        var __VLS_87;
        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
            ...{ class: "layer-dot" },
            ...{ style: ({ color: layer.color }) },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "layer-info" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
            ...{ class: "layer-name" },
        });
        (layer.name);
        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
            ...{ class: "layer-count" },
        });
        (layer.featureCount);
        const __VLS_92 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_93 = __VLS_asFunctionalComponent(__VLS_92, new __VLS_92({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            text: true,
            title: "定位到图层",
        }));
        const __VLS_94 = __VLS_93({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            text: true,
            title: "定位到图层",
        }, ...__VLS_functionalComponentArgsRest(__VLS_93));
        let __VLS_96;
        let __VLS_97;
        let __VLS_98;
        const __VLS_99 = {
            onClick: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.zoomToLayer(layer);
            }
        };
        __VLS_95.slots.default;
        var __VLS_95;
        const __VLS_100 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_101 = __VLS_asFunctionalComponent(__VLS_100, new __VLS_100({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            text: true,
        }));
        const __VLS_102 = __VLS_101({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            text: true,
        }, ...__VLS_functionalComponentArgsRest(__VLS_101));
        let __VLS_104;
        let __VLS_105;
        let __VLS_106;
        const __VLS_107 = {
            onClick: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.removeLayer(layer);
            }
        };
        __VLS_103.slots.default;
        var __VLS_103;
    }
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "panel detect-panel" },
    ...{ class: ({ expanded: __VLS_ctx.detectExpanded, dragging: __VLS_ctx.draggingPanel === 'detect' }) },
    ...{ style: ({ left: __VLS_ctx.panelPositions.detect.left + 'px', top: __VLS_ctx.panelPositions.detect.top + 'px' }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onMousedown: ((e) => __VLS_ctx.startDrag(e, 'detect')) },
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.detectExpanded = !__VLS_ctx.detectExpanded;
        } },
    ...{ class: "panel-header drag-handle" },
});
if (!__VLS_ctx.detectExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
else {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
if (__VLS_ctx.detectExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "panel-body" },
    });
    if (__VLS_ctx.workflow.confirmedAnalysis.value) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "ai-suggestion-box" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "ai-suggest-label" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "ai-suggest-desc" },
        });
        (__VLS_ctx.workflow.confirmedAnalysis.value.label);
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "ai-suggest-actions" },
        });
        const __VLS_108 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_109 = __VLS_asFunctionalComponent(__VLS_108, new __VLS_108({
            ...{ 'onClick': {} },
            size: "small",
            type: "success",
            ...{ style: {} },
            loading: (__VLS_ctx.analysisRunning),
        }));
        const __VLS_110 = __VLS_109({
            ...{ 'onClick': {} },
            size: "small",
            type: "success",
            ...{ style: {} },
            loading: (__VLS_ctx.analysisRunning),
        }, ...__VLS_functionalComponentArgsRest(__VLS_109));
        let __VLS_112;
        let __VLS_113;
        let __VLS_114;
        const __VLS_115 = {
            onClick: (__VLS_ctx.runAISuggestedAnalysis)
        };
        __VLS_111.slots.default;
        var __VLS_111;
        const __VLS_116 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_117 = __VLS_asFunctionalComponent(__VLS_116, new __VLS_116({
            ...{ 'onClick': {} },
            size: "small",
            text: true,
            type: "info",
            ...{ style: {} },
        }));
        const __VLS_118 = __VLS_117({
            ...{ 'onClick': {} },
            size: "small",
            text: true,
            type: "info",
            ...{ style: {} },
        }, ...__VLS_functionalComponentArgsRest(__VLS_117));
        let __VLS_120;
        let __VLS_121;
        let __VLS_122;
        const __VLS_123 = {
            onClick: (...[$event]) => {
                if (!(__VLS_ctx.detectExpanded))
                    return;
                if (!(__VLS_ctx.workflow.confirmedAnalysis.value))
                    return;
                __VLS_ctx.workflow.confirmedAnalysis.value = null;
            }
        };
        __VLS_119.slots.default;
        var __VLS_119;
    }
    else if (__VLS_ctx.workflow.state.value === 'ALL_UPLOADED') {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "analysis-choices-box" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "ai-suggest-label" },
        });
        const __VLS_124 = {}.ElCheckboxGroup;
        /** @type {[typeof __VLS_components.ElCheckboxGroup, typeof __VLS_components.elCheckboxGroup, typeof __VLS_components.ElCheckboxGroup, typeof __VLS_components.elCheckboxGroup, ]} */ ;
        // @ts-ignore
        const __VLS_125 = __VLS_asFunctionalComponent(__VLS_124, new __VLS_124({
            modelValue: (__VLS_ctx.checkedChoices),
        }));
        const __VLS_126 = __VLS_125({
            modelValue: (__VLS_ctx.checkedChoices),
        }, ...__VLS_functionalComponentArgsRest(__VLS_125));
        __VLS_127.slots.default;
        for (const [c] of __VLS_getVForSourceType((__VLS_ctx.workflow.suggestAnalysisChoices()))) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                key: (c.label),
                ...{ class: "choice-row" },
            });
            const __VLS_128 = {}.ElCheckbox;
            /** @type {[typeof __VLS_components.ElCheckbox, typeof __VLS_components.elCheckbox, ]} */ ;
            // @ts-ignore
            const __VLS_129 = __VLS_asFunctionalComponent(__VLS_128, new __VLS_128({
                label: (c.label),
                value: (c.label),
                size: "small",
            }));
            const __VLS_130 = __VLS_129({
                label: (c.label),
                value: (c.label),
                size: "small",
            }, ...__VLS_functionalComponentArgsRest(__VLS_129));
        }
        var __VLS_127;
        if (__VLS_ctx.checkedChoices.length) {
            const __VLS_132 = {}.ElButton;
            /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
            // @ts-ignore
            const __VLS_133 = __VLS_asFunctionalComponent(__VLS_132, new __VLS_132({
                ...{ 'onClick': {} },
                size: "small",
                type: "primary",
                ...{ style: {} },
            }));
            const __VLS_134 = __VLS_133({
                ...{ 'onClick': {} },
                size: "small",
                type: "primary",
                ...{ style: {} },
            }, ...__VLS_functionalComponentArgsRest(__VLS_133));
            let __VLS_136;
            let __VLS_137;
            let __VLS_138;
            const __VLS_139 = {
                onClick: (__VLS_ctx.runSelectedAnalysis)
            };
            __VLS_135.slots.default;
            (__VLS_ctx.checkedChoices.length);
            var __VLS_135;
        }
    }
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "form-row" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.label, __VLS_intrinsicElements.label)({});
    const __VLS_140 = {}.ElSelect;
    /** @type {[typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, ]} */ ;
    // @ts-ignore
    const __VLS_141 = __VLS_asFunctionalComponent(__VLS_140, new __VLS_140({
        modelValue: (__VLS_ctx.manualSource),
        size: "small",
        placeholder: "选择源图层",
        ...{ style: {} },
    }));
    const __VLS_142 = __VLS_141({
        modelValue: (__VLS_ctx.manualSource),
        size: "small",
        placeholder: "选择源图层",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_141));
    __VLS_143.slots.default;
    for (const [f] of __VLS_getVForSourceType((__VLS_ctx.availableForAnalysis))) {
        const __VLS_144 = {}.ElOption;
        /** @type {[typeof __VLS_components.ElOption, typeof __VLS_components.elOption, ]} */ ;
        // @ts-ignore
        const __VLS_145 = __VLS_asFunctionalComponent(__VLS_144, new __VLS_144({
            key: (f.key),
            label: (f.label),
            value: (f.key),
        }));
        const __VLS_146 = __VLS_145({
            key: (f.key),
            label: (f.label),
            value: (f.key),
        }, ...__VLS_functionalComponentArgsRest(__VLS_145));
    }
    var __VLS_143;
    if (__VLS_ctx.manualAlgorithm !== 'buffer') {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "form-row" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.label, __VLS_intrinsicElements.label)({});
        const __VLS_148 = {}.ElSelect;
        /** @type {[typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, ]} */ ;
        // @ts-ignore
        const __VLS_149 = __VLS_asFunctionalComponent(__VLS_148, new __VLS_148({
            modelValue: (__VLS_ctx.manualTarget),
            size: "small",
            placeholder: "选择目标图层",
            ...{ style: {} },
        }));
        const __VLS_150 = __VLS_149({
            modelValue: (__VLS_ctx.manualTarget),
            size: "small",
            placeholder: "选择目标图层",
            ...{ style: {} },
        }, ...__VLS_functionalComponentArgsRest(__VLS_149));
        __VLS_151.slots.default;
        for (const [f] of __VLS_getVForSourceType((__VLS_ctx.availableTargetsForAnalysis))) {
            const __VLS_152 = {}.ElOption;
            /** @type {[typeof __VLS_components.ElOption, typeof __VLS_components.elOption, ]} */ ;
            // @ts-ignore
            const __VLS_153 = __VLS_asFunctionalComponent(__VLS_152, new __VLS_152({
                key: (f.key),
                label: (f.label),
                value: (f.key),
            }));
            const __VLS_154 = __VLS_153({
                key: (f.key),
                label: (f.label),
                value: (f.key),
            }, ...__VLS_functionalComponentArgsRest(__VLS_153));
        }
        var __VLS_151;
    }
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "form-row" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.label, __VLS_intrinsicElements.label)({});
    const __VLS_156 = {}.ElSelect;
    /** @type {[typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, typeof __VLS_components.ElSelect, typeof __VLS_components.elSelect, ]} */ ;
    // @ts-ignore
    const __VLS_157 = __VLS_asFunctionalComponent(__VLS_156, new __VLS_156({
        modelValue: (__VLS_ctx.manualAlgorithm),
        size: "small",
        ...{ style: {} },
    }));
    const __VLS_158 = __VLS_157({
        modelValue: (__VLS_ctx.manualAlgorithm),
        size: "small",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_157));
    __VLS_159.slots.default;
    for (const [a] of __VLS_getVForSourceType((__VLS_ctx.algorithms))) {
        const __VLS_160 = {}.ElOption;
        /** @type {[typeof __VLS_components.ElOption, typeof __VLS_components.elOption, ]} */ ;
        // @ts-ignore
        const __VLS_161 = __VLS_asFunctionalComponent(__VLS_160, new __VLS_160({
            key: (a.value),
            label: (a.label),
            value: (a.value),
        }));
        const __VLS_162 = __VLS_161({
            key: (a.value),
            label: (a.label),
            value: (a.value),
        }, ...__VLS_functionalComponentArgsRest(__VLS_161));
    }
    var __VLS_159;
    if (__VLS_ctx.manualAlgorithm === 'buffer' || __VLS_ctx.manualAlgorithm === 'buffer_intersection') {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "form-row" },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.label, __VLS_intrinsicElements.label)({});
        const __VLS_164 = {}.ElInputNumber;
        /** @type {[typeof __VLS_components.ElInputNumber, typeof __VLS_components.elInputNumber, ]} */ ;
        // @ts-ignore
        const __VLS_165 = __VLS_asFunctionalComponent(__VLS_164, new __VLS_164({
            modelValue: (__VLS_ctx.bufferDistance),
            size: "small",
            min: (1),
            max: (1000000),
            step: (100),
            ...{ style: {} },
        }));
        const __VLS_166 = __VLS_165({
            modelValue: (__VLS_ctx.bufferDistance),
            size: "small",
            min: (1),
            max: (1000000),
            step: (100),
            ...{ style: {} },
        }, ...__VLS_functionalComponentArgsRest(__VLS_165));
    }
    const __VLS_168 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_169 = __VLS_asFunctionalComponent(__VLS_168, new __VLS_168({
        ...{ 'onClick': {} },
        type: "success",
        size: "small",
        ...{ style: {} },
        loading: (__VLS_ctx.analysisRunning),
        disabled: (!__VLS_ctx.canRunAnalysis || __VLS_ctx.fullCrossRunning),
    }));
    const __VLS_170 = __VLS_169({
        ...{ 'onClick': {} },
        type: "success",
        size: "small",
        ...{ style: {} },
        loading: (__VLS_ctx.analysisRunning),
        disabled: (!__VLS_ctx.canRunAnalysis || __VLS_ctx.fullCrossRunning),
    }, ...__VLS_functionalComponentArgsRest(__VLS_169));
    let __VLS_172;
    let __VLS_173;
    let __VLS_174;
    const __VLS_175 = {
        onClick: (__VLS_ctx.runManualAnalysis)
    };
    __VLS_171.slots.default;
    var __VLS_171;
    const __VLS_176 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_177 = __VLS_asFunctionalComponent(__VLS_176, new __VLS_176({
        ...{ 'onClick': {} },
        type: "warning",
        size: "small",
        ...{ style: {} },
        loading: (__VLS_ctx.fullCrossRunning),
        disabled: (__VLS_ctx.analysisRunning),
    }));
    const __VLS_178 = __VLS_177({
        ...{ 'onClick': {} },
        type: "warning",
        size: "small",
        ...{ style: {} },
        loading: (__VLS_ctx.fullCrossRunning),
        disabled: (__VLS_ctx.analysisRunning),
    }, ...__VLS_functionalComponentArgsRest(__VLS_177));
    let __VLS_180;
    let __VLS_181;
    let __VLS_182;
    const __VLS_183 = {
        onClick: (__VLS_ctx.runFullCrossDetect)
    };
    __VLS_179.slots.default;
    var __VLS_179;
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "panel export-panel" },
    ...{ class: ({ expanded: __VLS_ctx.exportPanelExpanded, dragging: __VLS_ctx.draggingPanel === 'export' }) },
    ...{ style: ({ left: __VLS_ctx.panelPositions.export.left + 'px', top: __VLS_ctx.panelPositions.export.top + 'px' }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onMousedown: ((e) => __VLS_ctx.startDrag(e, 'export')) },
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.exportPanelExpanded = !__VLS_ctx.exportPanelExpanded;
        } },
    ...{ class: "panel-header drag-handle" },
});
if (!__VLS_ctx.exportPanelExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
else {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
if (__VLS_ctx.exportPanelExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "panel-body" },
    });
    const __VLS_184 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_185 = __VLS_asFunctionalComponent(__VLS_184, new __VLS_184({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "info",
        ...{ style: {} },
    }));
    const __VLS_186 = __VLS_185({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "info",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_185));
    let __VLS_188;
    let __VLS_189;
    let __VLS_190;
    const __VLS_191 = {
        onClick: (__VLS_ctx.fetchExportHistory)
    };
    __VLS_187.slots.default;
    var __VLS_187;
    if (__VLS_ctx.exportHistory.length === 0) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "empty-hint" },
        });
    }
    else {
        for (const [item] of __VLS_getVForSourceType((__VLS_ctx.exportHistory))) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                key: (item.date + item.report_name),
                ...{ class: "export-history-item" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ onClick: (...[$event]) => {
                        if (!(__VLS_ctx.exportPanelExpanded))
                            return;
                        if (!!(__VLS_ctx.exportHistory.length === 0))
                            return;
                        __VLS_ctx.expandedExport === `${item.date}/${item.report_name}` ? __VLS_ctx.expandedExport = '' : __VLS_ctx.expandedExport = `${item.date}/${item.report_name}`;
                    } },
                ...{ class: "export-history-header" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "export-history-info" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "export-history-date" },
            });
            (item.date);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "export-history-name" },
            });
            (item.report_name);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "export-history-files" },
            });
            (item.file_count);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "export-history-arrow" },
            });
            (__VLS_ctx.expandedExport === `${item.date}/${item.report_name}` ? '▲' : '▼');
            if (__VLS_ctx.expandedExport === `${item.date}/${item.report_name}`) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ class: "export-history-detail" },
                });
                for (const [f] of __VLS_getVForSourceType((item.files))) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                        key: (f.name),
                        ...{ class: "export-file-row" },
                    });
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                        ...{ class: "export-file-name" },
                    });
                    (f.name);
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                        ...{ class: "export-file-size" },
                    });
                    (__VLS_ctx.formatSize(f.size));
                    const __VLS_192 = {}.ElButton;
                    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                    // @ts-ignore
                    const __VLS_193 = __VLS_asFunctionalComponent(__VLS_192, new __VLS_192({
                        ...{ 'onClick': {} },
                        size: "small",
                        text: true,
                        type: "primary",
                    }));
                    const __VLS_194 = __VLS_193({
                        ...{ 'onClick': {} },
                        size: "small",
                        text: true,
                        type: "primary",
                    }, ...__VLS_functionalComponentArgsRest(__VLS_193));
                    let __VLS_196;
                    let __VLS_197;
                    let __VLS_198;
                    const __VLS_199 = {
                        onClick: (...[$event]) => {
                            if (!(__VLS_ctx.exportPanelExpanded))
                                return;
                            if (!!(__VLS_ctx.exportHistory.length === 0))
                                return;
                            if (!(__VLS_ctx.expandedExport === `${item.date}/${item.report_name}`))
                                return;
                            __VLS_ctx.downloadExportFile(item.date, item.report_name, f.name);
                        }
                    };
                    __VLS_195.slots.default;
                    var __VLS_195;
                }
                const __VLS_200 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_201 = __VLS_asFunctionalComponent(__VLS_200, new __VLS_200({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                    plain: true,
                    ...{ style: {} },
                }));
                const __VLS_202 = __VLS_201({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                    plain: true,
                    ...{ style: {} },
                }, ...__VLS_functionalComponentArgsRest(__VLS_201));
                let __VLS_204;
                let __VLS_205;
                let __VLS_206;
                const __VLS_207 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.exportPanelExpanded))
                            return;
                        if (!!(__VLS_ctx.exportHistory.length === 0))
                            return;
                        if (!(__VLS_ctx.expandedExport === `${item.date}/${item.report_name}`))
                            return;
                        __VLS_ctx.downloadExportZip(item.date, item.report_name);
                    }
                };
                __VLS_203.slots.default;
                var __VLS_203;
            }
        }
    }
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "panel results-panel" },
    ...{ class: ({ expanded: __VLS_ctx.resultsExpanded, dragging: __VLS_ctx.draggingPanel === 'results' }) },
    ...{ style: ({ left: __VLS_ctx.panelPositions.results.left + 'px', top: __VLS_ctx.panelPositions.results.top + 'px' }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onMousedown: ((e) => __VLS_ctx.startDrag(e, 'results')) },
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.resultsExpanded = !__VLS_ctx.resultsExpanded;
        } },
    ...{ class: "panel-header drag-handle" },
});
if (!__VLS_ctx.resultsExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
else {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-title" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "panel-toggle" },
    });
}
if (__VLS_ctx.resultsExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "panel-body" },
    });
    const __VLS_208 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_209 = __VLS_asFunctionalComponent(__VLS_208, new __VLS_208({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "warning",
        ...{ style: {} },
    }));
    const __VLS_210 = __VLS_209({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "warning",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_209));
    let __VLS_212;
    let __VLS_213;
    let __VLS_214;
    const __VLS_215 = {
        onClick: (__VLS_ctx.refreshResults)
    };
    __VLS_211.slots.default;
    var __VLS_211;
    if (Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "empty-hint" },
        });
    }
    else {
        for (const [batch] of __VLS_getVForSourceType((__VLS_ctx.sortedBatches))) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                key: (batch.batchId),
                ...{ class: "result-batch" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        batch.expanded = !batch.expanded;
                    } },
                ...{ class: "batch-header" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-time" },
            });
            (batch.time);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-label" },
            });
            (batch.label);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-file-count" },
            });
            (batch.filenames.length);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-arrow" },
            });
            (batch.expanded ? '▲' : '▼');
            if (batch.expanded) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ class: "batch-body" },
                });
                for (const [filename] of __VLS_getVForSourceType((batch.filenames))) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                        key: (filename),
                        ...{ class: "result-item-wrap" },
                    });
                    if (__VLS_ctx.resultFileMap[filename]) {
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "result-item" },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                            ...{ class: "layer-dot" },
                            ...{ style: {} },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ onClick: (...[$event]) => {
                                    if (!(__VLS_ctx.resultsExpanded))
                                        return;
                                    if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                        return;
                                    if (!(batch.expanded))
                                        return;
                                    if (!(__VLS_ctx.resultFileMap[filename]))
                                        return;
                                    __VLS_ctx.zoomToResult(filename);
                                } },
                            ...{ class: "layer-info" },
                            ...{ style: {} },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                            ...{ class: "layer-name" },
                            title: (filename),
                        });
                        (filename);
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                            ...{ class: "layer-count" },
                        });
                        (__VLS_ctx.formatSize(__VLS_ctx.resultFileMap[filename].size));
                        const __VLS_216 = {}.ElButton;
                        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                        // @ts-ignore
                        const __VLS_217 = __VLS_asFunctionalComponent(__VLS_216, new __VLS_216({
                            ...{ 'onClick': {} },
                            size: "small",
                            text: true,
                            type: "success",
                            title: "面积统计",
                        }));
                        const __VLS_218 = __VLS_217({
                            ...{ 'onClick': {} },
                            size: "small",
                            text: true,
                            type: "success",
                            title: "面积统计",
                        }, ...__VLS_functionalComponentArgsRest(__VLS_217));
                        let __VLS_220;
                        let __VLS_221;
                        let __VLS_222;
                        const __VLS_223 = {
                            onClick: (...[$event]) => {
                                if (!(__VLS_ctx.resultsExpanded))
                                    return;
                                if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                    return;
                                if (!(batch.expanded))
                                    return;
                                if (!(__VLS_ctx.resultFileMap[filename]))
                                    return;
                                __VLS_ctx.toggleAreaStats(filename);
                            }
                        };
                        __VLS_219.slots.default;
                        (__VLS_ctx.expandedStats === filename ? '收起' : '查看');
                        var __VLS_219;
                        if (__VLS_ctx.resultLoading.has(filename)) {
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                                ...{ class: "result-loading" },
                            });
                        }
                        else {
                            const __VLS_224 = {}.ElCheckbox;
                            /** @type {[typeof __VLS_components.ElCheckbox, typeof __VLS_components.elCheckbox, ]} */ ;
                            // @ts-ignore
                            const __VLS_225 = __VLS_asFunctionalComponent(__VLS_224, new __VLS_224({
                                ...{ 'onChange': {} },
                                modelValue: (__VLS_ctx.resultFileMap[filename].visible),
                                size: "small",
                            }));
                            const __VLS_226 = __VLS_225({
                                ...{ 'onChange': {} },
                                modelValue: (__VLS_ctx.resultFileMap[filename].visible),
                                size: "small",
                            }, ...__VLS_functionalComponentArgsRest(__VLS_225));
                            let __VLS_228;
                            let __VLS_229;
                            let __VLS_230;
                            const __VLS_231 = {
                                onChange: ((val) => __VLS_ctx.toggleResultFile(__VLS_ctx.resultFileMap[filename], val))
                            };
                            var __VLS_227;
                        }
                        const __VLS_232 = {}.ElButton;
                        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                        // @ts-ignore
                        const __VLS_233 = __VLS_asFunctionalComponent(__VLS_232, new __VLS_232({
                            ...{ 'onClick': {} },
                            ...{ class: "download-btn-small" },
                            size: "small",
                            text: true,
                            type: "info",
                            title: "下载SHP",
                        }));
                        const __VLS_234 = __VLS_233({
                            ...{ 'onClick': {} },
                            ...{ class: "download-btn-small" },
                            size: "small",
                            text: true,
                            type: "info",
                            title: "下载SHP",
                        }, ...__VLS_functionalComponentArgsRest(__VLS_233));
                        let __VLS_236;
                        let __VLS_237;
                        let __VLS_238;
                        const __VLS_239 = {
                            onClick: (...[$event]) => {
                                if (!(__VLS_ctx.resultsExpanded))
                                    return;
                                if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                    return;
                                if (!(batch.expanded))
                                    return;
                                if (!(__VLS_ctx.resultFileMap[filename]))
                                    return;
                                __VLS_ctx.downloadResult(filename, 'shp');
                            }
                        };
                        __VLS_235.slots.default;
                        var __VLS_235;
                        const __VLS_240 = {}.ElButton;
                        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                        // @ts-ignore
                        const __VLS_241 = __VLS_asFunctionalComponent(__VLS_240, new __VLS_240({
                            ...{ 'onClick': {} },
                            ...{ class: "download-btn-small" },
                            size: "small",
                            text: true,
                            type: "info",
                            title: "下载GeoJSON",
                        }));
                        const __VLS_242 = __VLS_241({
                            ...{ 'onClick': {} },
                            ...{ class: "download-btn-small" },
                            size: "small",
                            text: true,
                            type: "info",
                            title: "下载GeoJSON",
                        }, ...__VLS_functionalComponentArgsRest(__VLS_241));
                        let __VLS_244;
                        let __VLS_245;
                        let __VLS_246;
                        const __VLS_247 = {
                            onClick: (...[$event]) => {
                                if (!(__VLS_ctx.resultsExpanded))
                                    return;
                                if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                    return;
                                if (!(batch.expanded))
                                    return;
                                if (!(__VLS_ctx.resultFileMap[filename]))
                                    return;
                                __VLS_ctx.downloadResult(filename, 'geojson');
                            }
                        };
                        __VLS_243.slots.default;
                        var __VLS_243;
                        const __VLS_248 = {}.ElButton;
                        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                        // @ts-ignore
                        const __VLS_249 = __VLS_asFunctionalComponent(__VLS_248, new __VLS_248({
                            ...{ 'onClick': {} },
                            size: "small",
                            type: "danger",
                            text: true,
                        }));
                        const __VLS_250 = __VLS_249({
                            ...{ 'onClick': {} },
                            size: "small",
                            type: "danger",
                            text: true,
                        }, ...__VLS_functionalComponentArgsRest(__VLS_249));
                        let __VLS_252;
                        let __VLS_253;
                        let __VLS_254;
                        const __VLS_255 = {
                            onClick: (...[$event]) => {
                                if (!(__VLS_ctx.resultsExpanded))
                                    return;
                                if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                    return;
                                if (!(batch.expanded))
                                    return;
                                if (!(__VLS_ctx.resultFileMap[filename]))
                                    return;
                                __VLS_ctx.removeResultFile(filename);
                            }
                        };
                        __VLS_251.slots.default;
                        var __VLS_251;
                    }
                    if (__VLS_ctx.expandedStats === filename) {
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-panel" },
                        });
                        if (__VLS_ctx.areaStatsLoading === filename) {
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                                ...{ class: "area-stats-loading" },
                            });
                        }
                        else if (__VLS_ctx.areaStats[filename]) {
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({});
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                                ...{ class: "area-stats-row" },
                            });
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            (__VLS_ctx.areaStats[filename].total_area_sqkm >= 0.01 ? __VLS_ctx.areaStats[filename].total_area_sqkm.toFixed(2) + ' km²' : __VLS_ctx.areaStats[filename].total_area_hectare?.toFixed(2) + ' ha');
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                                ...{ class: "area-stats-row" },
                            });
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            (__VLS_ctx.areaStats[filename].total_area_mu?.toLocaleString());
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                                ...{ class: "area-stats-row" },
                            });
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                            (__VLS_ctx.areaStats[filename].polygon_count);
                        }
                        else if (__VLS_ctx.areaStatsError[filename]) {
                            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                                ...{ class: "area-stats-error" },
                            });
                            (__VLS_ctx.areaStatsError[filename]);
                        }
                    }
                }
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ class: "batch-actions" },
                });
                const __VLS_256 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_257 = __VLS_asFunctionalComponent(__VLS_256, new __VLS_256({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                }));
                const __VLS_258 = __VLS_257({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                }, ...__VLS_functionalComponentArgsRest(__VLS_257));
                let __VLS_260;
                let __VLS_261;
                let __VLS_262;
                const __VLS_263 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(batch.expanded))
                            return;
                        __VLS_ctx.interpretBatch(batch);
                    }
                };
                __VLS_259.slots.default;
                var __VLS_259;
                const __VLS_264 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_265 = __VLS_asFunctionalComponent(__VLS_264, new __VLS_264({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }));
                const __VLS_266 = __VLS_265({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }, ...__VLS_functionalComponentArgsRest(__VLS_265));
                let __VLS_268;
                let __VLS_269;
                let __VLS_270;
                const __VLS_271 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(batch.expanded))
                            return;
                        __VLS_ctx.removeBatch(batch);
                    }
                };
                __VLS_267.slots.default;
                var __VLS_267;
            }
        }
        if (__VLS_ctx.unbatchedResults.length > 0) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "result-batch" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "batch-header" },
                ...{ style: {} },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-label" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-file-count" },
            });
            (__VLS_ctx.unbatchedResults.length);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "batch-body" },
            });
            for (const [file] of __VLS_getVForSourceType((__VLS_ctx.unbatchedResults))) {
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    key: (file.filename),
                    ...{ class: "result-item-wrap" },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ class: "result-item" },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "layer-dot" },
                    ...{ style: {} },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                    ...{ onClick: (...[$event]) => {
                            if (!(__VLS_ctx.resultsExpanded))
                                return;
                            if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                                return;
                            if (!(__VLS_ctx.unbatchedResults.length > 0))
                                return;
                            __VLS_ctx.zoomToResult(file.filename);
                        } },
                    ...{ class: "layer-info" },
                    ...{ style: {} },
                });
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "layer-name" },
                    title: (file.filename),
                });
                (file.filename);
                __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                    ...{ class: "layer-count" },
                });
                (__VLS_ctx.formatSize(file.size));
                const __VLS_272 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_273 = __VLS_asFunctionalComponent(__VLS_272, new __VLS_272({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "primary",
                    title: "AI解读",
                }));
                const __VLS_274 = __VLS_273({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "primary",
                    title: "AI解读",
                }, ...__VLS_functionalComponentArgsRest(__VLS_273));
                let __VLS_276;
                let __VLS_277;
                let __VLS_278;
                const __VLS_279 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(__VLS_ctx.unbatchedResults.length > 0))
                            return;
                        __VLS_ctx.interpretResult(file);
                    }
                };
                __VLS_275.slots.default;
                var __VLS_275;
                const __VLS_280 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_281 = __VLS_asFunctionalComponent(__VLS_280, new __VLS_280({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "success",
                    title: "面积统计",
                }));
                const __VLS_282 = __VLS_281({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "success",
                    title: "面积统计",
                }, ...__VLS_functionalComponentArgsRest(__VLS_281));
                let __VLS_284;
                let __VLS_285;
                let __VLS_286;
                const __VLS_287 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(__VLS_ctx.unbatchedResults.length > 0))
                            return;
                        __VLS_ctx.toggleAreaStats(file.filename);
                    }
                };
                __VLS_283.slots.default;
                (__VLS_ctx.expandedStats === file.filename ? '收起' : '查看');
                var __VLS_283;
                if (__VLS_ctx.resultLoading.has(file.filename)) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                        ...{ class: "result-loading" },
                    });
                }
                else {
                    const __VLS_288 = {}.ElCheckbox;
                    /** @type {[typeof __VLS_components.ElCheckbox, typeof __VLS_components.elCheckbox, ]} */ ;
                    // @ts-ignore
                    const __VLS_289 = __VLS_asFunctionalComponent(__VLS_288, new __VLS_288({
                        ...{ 'onChange': {} },
                        modelValue: (file.visible),
                        size: "small",
                    }));
                    const __VLS_290 = __VLS_289({
                        ...{ 'onChange': {} },
                        modelValue: (file.visible),
                        size: "small",
                    }, ...__VLS_functionalComponentArgsRest(__VLS_289));
                    let __VLS_292;
                    let __VLS_293;
                    let __VLS_294;
                    const __VLS_295 = {
                        onChange: ((val) => __VLS_ctx.toggleResultFile(file, val))
                    };
                    var __VLS_291;
                }
                const __VLS_296 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_297 = __VLS_asFunctionalComponent(__VLS_296, new __VLS_296({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载SHP",
                }));
                const __VLS_298 = __VLS_297({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载SHP",
                }, ...__VLS_functionalComponentArgsRest(__VLS_297));
                let __VLS_300;
                let __VLS_301;
                let __VLS_302;
                const __VLS_303 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(__VLS_ctx.unbatchedResults.length > 0))
                            return;
                        __VLS_ctx.downloadResult(file.filename, 'shp');
                    }
                };
                __VLS_299.slots.default;
                var __VLS_299;
                const __VLS_304 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_305 = __VLS_asFunctionalComponent(__VLS_304, new __VLS_304({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载GeoJSON",
                }));
                const __VLS_306 = __VLS_305({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载GeoJSON",
                }, ...__VLS_functionalComponentArgsRest(__VLS_305));
                let __VLS_308;
                let __VLS_309;
                let __VLS_310;
                const __VLS_311 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(__VLS_ctx.unbatchedResults.length > 0))
                            return;
                        __VLS_ctx.downloadResult(file.filename, 'geojson');
                    }
                };
                __VLS_307.slots.default;
                var __VLS_307;
                const __VLS_312 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_313 = __VLS_asFunctionalComponent(__VLS_312, new __VLS_312({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }));
                const __VLS_314 = __VLS_313({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }, ...__VLS_functionalComponentArgsRest(__VLS_313));
                let __VLS_316;
                let __VLS_317;
                let __VLS_318;
                const __VLS_319 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(Object.keys(__VLS_ctx.resultBatches).length === 0 && __VLS_ctx.unbatchedResults.length === 0))
                            return;
                        if (!(__VLS_ctx.unbatchedResults.length > 0))
                            return;
                        __VLS_ctx.removeResultFile(file.filename);
                    }
                };
                __VLS_315.slots.default;
                var __VLS_315;
                if (__VLS_ctx.expandedStats === file.filename) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                        ...{ class: "area-stats-panel" },
                    });
                    if (__VLS_ctx.areaStatsLoading === file.filename) {
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-loading" },
                        });
                    }
                    else if (__VLS_ctx.areaStats[file.filename]) {
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({});
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-row" },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        (__VLS_ctx.areaStats[file.filename].total_area_sqkm >= 0.01 ? __VLS_ctx.areaStats[file.filename].total_area_sqkm.toFixed(2) + ' km²' : __VLS_ctx.areaStats[file.filename].total_area_hectare?.toFixed(2) + ' ha');
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-row" },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        (__VLS_ctx.areaStats[file.filename].total_area_mu?.toLocaleString());
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-row" },
                        });
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({});
                        (__VLS_ctx.areaStats[file.filename].polygon_count);
                    }
                    else if (__VLS_ctx.areaStatsError[file.filename]) {
                        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                            ...{ class: "area-stats-error" },
                        });
                        (__VLS_ctx.areaStatsError[file.filename]);
                    }
                }
            }
        }
        const __VLS_320 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_321 = __VLS_asFunctionalComponent(__VLS_320, new __VLS_320({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            plain: true,
            ...{ style: {} },
        }));
        const __VLS_322 = __VLS_321({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            plain: true,
            ...{ style: {} },
        }, ...__VLS_functionalComponentArgsRest(__VLS_321));
        let __VLS_324;
        let __VLS_325;
        let __VLS_326;
        const __VLS_327 = {
            onClick: (__VLS_ctx.clearAnalysisResults)
        };
        __VLS_323.slots.default;
        var __VLS_323;
        const __VLS_328 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_329 = __VLS_asFunctionalComponent(__VLS_328, new __VLS_328({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            plain: true,
            ...{ style: {} },
            disabled: (__VLS_ctx.exportingReport),
        }));
        const __VLS_330 = __VLS_329({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            plain: true,
            ...{ style: {} },
            disabled: (__VLS_ctx.exportingReport),
        }, ...__VLS_functionalComponentArgsRest(__VLS_329));
        let __VLS_332;
        let __VLS_333;
        let __VLS_334;
        const __VLS_335 = {
            onClick: (__VLS_ctx.exportAnalysisReport)
        };
        __VLS_331.slots.default;
        (__VLS_ctx.exportingReport ? '生成报告中...' : '导出报告');
        var __VLS_331;
    }
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "chat-bar" },
    ...{ class: ({ expanded: __VLS_ctx.chatExpanded }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.chatExpanded = !__VLS_ctx.chatExpanded;
        } },
    ...{ class: "chat-bar-header" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
    ...{ class: "chat-bar-title" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
    ...{ class: "chat-bar-toggle" },
});
(__VLS_ctx.chatExpanded ? '收起' : '展开');
if (__VLS_ctx.chatExpanded) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "chat-bar-body" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "chat-messages" },
        ref: "chatMsgsRef",
    });
    /** @type {typeof __VLS_ctx.chatMsgsRef} */ ;
    if (__VLS_ctx.chatMessages.length === 0) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "chat-empty" },
        });
    }
    for (const [msg, i] of __VLS_getVForSourceType((__VLS_ctx.chatMessages))) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            key: (i),
            ...{ class: (['chat-msg', msg.role]) },
        });
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "chat-msg-text" },
        });
        (msg.content);
    }
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "chat-input-row" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.input)({
        ...{ onKeyup: (__VLS_ctx.sendChat) },
        ...{ class: "chat-input" },
        placeholder: "输入你想了解的问题...",
    });
    (__VLS_ctx.chatInput);
    const __VLS_336 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_337 = __VLS_asFunctionalComponent(__VLS_336, new __VLS_336({
        ...{ 'onClick': {} },
        size: "small",
        type: "primary",
        disabled: (!__VLS_ctx.chatInput.trim()),
    }));
    const __VLS_338 = __VLS_337({
        ...{ 'onClick': {} },
        size: "small",
        type: "primary",
        disabled: (!__VLS_ctx.chatInput.trim()),
    }, ...__VLS_functionalComponentArgsRest(__VLS_337));
    let __VLS_340;
    let __VLS_341;
    let __VLS_342;
    const __VLS_343 = {
        onClick: (__VLS_ctx.sendChat)
    };
    __VLS_339.slots.default;
    var __VLS_339;
    const __VLS_344 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_345 = __VLS_asFunctionalComponent(__VLS_344, new __VLS_344({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
    }));
    const __VLS_346 = __VLS_345({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
    }, ...__VLS_functionalComponentArgsRest(__VLS_345));
    let __VLS_348;
    let __VLS_349;
    let __VLS_350;
    const __VLS_351 = {
        onClick: (__VLS_ctx.sendAnalysisSummary)
    };
    __VLS_347.slots.default;
    var __VLS_347;
}
/** @type {__VLS_StyleScopedClasses['sanqu-wrap']} */ ;
/** @type {__VLS_StyleScopedClasses['center']} */ ;
/** @type {__VLS_StyleScopedClasses['map']} */ ;
/** @type {__VLS_StyleScopedClasses['basemap-switch']} */ ;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['dragging']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-body']} */ ;
/** @type {__VLS_StyleScopedClasses['section-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-note']} */ ;
/** @type {__VLS_StyleScopedClasses['section-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['category-card']} */ ;
/** @type {__VLS_StyleScopedClasses['current-upload-type']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-header']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-name']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-counter']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-btn']} */ ;
/** @type {__VLS_StyleScopedClasses['file-input-overlay']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-files']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-file-row']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-file-name']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-file-count']} */ ;
/** @type {__VLS_StyleScopedClasses['pending-types-section']} */ ;
/** @type {__VLS_StyleScopedClasses['pending-label']} */ ;
/** @type {__VLS_StyleScopedClasses['pending-type-row']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-actions']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-note']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-footer']} */ ;
/** @type {__VLS_StyleScopedClasses['section-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['section-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['category-card']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-header']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-name']} */ ;
/** @type {__VLS_StyleScopedClasses['cat-counter']} */ ;
/** @type {__VLS_StyleScopedClasses['upload-actions']} */ ;
/** @type {__VLS_StyleScopedClasses['section-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['layers-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['dragging']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-body']} */ ;
/** @type {__VLS_StyleScopedClasses['empty-hint']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-item']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-info']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-name']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-count']} */ ;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['detect-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['dragging']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-body']} */ ;
/** @type {__VLS_StyleScopedClasses['ai-suggestion-box']} */ ;
/** @type {__VLS_StyleScopedClasses['ai-suggest-label']} */ ;
/** @type {__VLS_StyleScopedClasses['ai-suggest-desc']} */ ;
/** @type {__VLS_StyleScopedClasses['ai-suggest-actions']} */ ;
/** @type {__VLS_StyleScopedClasses['analysis-choices-box']} */ ;
/** @type {__VLS_StyleScopedClasses['ai-suggest-label']} */ ;
/** @type {__VLS_StyleScopedClasses['choice-row']} */ ;
/** @type {__VLS_StyleScopedClasses['form-row']} */ ;
/** @type {__VLS_StyleScopedClasses['form-row']} */ ;
/** @type {__VLS_StyleScopedClasses['form-row']} */ ;
/** @type {__VLS_StyleScopedClasses['form-row']} */ ;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['export-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['dragging']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-body']} */ ;
/** @type {__VLS_StyleScopedClasses['empty-hint']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-item']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-header']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-info']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-date']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-name']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-files']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-arrow']} */ ;
/** @type {__VLS_StyleScopedClasses['export-history-detail']} */ ;
/** @type {__VLS_StyleScopedClasses['export-file-row']} */ ;
/** @type {__VLS_StyleScopedClasses['export-file-name']} */ ;
/** @type {__VLS_StyleScopedClasses['export-file-size']} */ ;
/** @type {__VLS_StyleScopedClasses['panel']} */ ;
/** @type {__VLS_StyleScopedClasses['results-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['dragging']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-header']} */ ;
/** @type {__VLS_StyleScopedClasses['drag-handle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-title']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['panel-body']} */ ;
/** @type {__VLS_StyleScopedClasses['empty-hint']} */ ;
/** @type {__VLS_StyleScopedClasses['result-batch']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-header']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-time']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-label']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-file-count']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-arrow']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-body']} */ ;
/** @type {__VLS_StyleScopedClasses['result-item-wrap']} */ ;
/** @type {__VLS_StyleScopedClasses['result-item']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-info']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-name']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-count']} */ ;
/** @type {__VLS_StyleScopedClasses['result-loading']} */ ;
/** @type {__VLS_StyleScopedClasses['download-btn-small']} */ ;
/** @type {__VLS_StyleScopedClasses['download-btn-small']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-loading']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-error']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-actions']} */ ;
/** @type {__VLS_StyleScopedClasses['result-batch']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-header']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-label']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-file-count']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-body']} */ ;
/** @type {__VLS_StyleScopedClasses['result-item-wrap']} */ ;
/** @type {__VLS_StyleScopedClasses['result-item']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-dot']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-info']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-name']} */ ;
/** @type {__VLS_StyleScopedClasses['layer-count']} */ ;
/** @type {__VLS_StyleScopedClasses['result-loading']} */ ;
/** @type {__VLS_StyleScopedClasses['download-btn-small']} */ ;
/** @type {__VLS_StyleScopedClasses['download-btn-small']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-panel']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-loading']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-row']} */ ;
/** @type {__VLS_StyleScopedClasses['area-stats-error']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar']} */ ;
/** @type {__VLS_StyleScopedClasses['expanded']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-header']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-title']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-body']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-messages']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-empty']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg-text']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-input-row']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-input']} */ ;
var __VLS_dollars;
const __VLS_self = (await import('vue')).defineComponent({
    setup() {
        return {
            categories: categories,
            algorithms: algorithms,
            mapRef: mapRef,
            chatMsgsRef: chatMsgsRef,
            basemap: basemap,
            panelPositions: panelPositions,
            resetPanelPositions: resetPanelPositions,
            draggingPanel: draggingPanel,
            wrapRef: wrapRef,
            startDrag: startDrag,
            uploadExpanded: uploadExpanded,
            layersExpanded: layersExpanded,
            detectExpanded: detectExpanded,
            exportPanelExpanded: exportPanelExpanded,
            resultsExpanded: resultsExpanded,
            uploadingCat: uploadingCat,
            isUploading: isUploading,
            layers: layers,
            categoryCounters: categoryCounters,
            categoryFiles: categoryFiles,
            resultLoading: resultLoading,
            analysisRunning: analysisRunning,
            manualSource: manualSource,
            manualTarget: manualTarget,
            manualAlgorithm: manualAlgorithm,
            bufferDistance: bufferDistance,
            fullCrossRunning: fullCrossRunning,
            exportingReport: exportingReport,
            exportHistory: exportHistory,
            resultBatches: resultBatches,
            unbatchedResults: unbatchedResults,
            sortedBatches: sortedBatches,
            resultFileMap: resultFileMap,
            expandedStats: expandedStats,
            expandedExport: expandedExport,
            areaStats: areaStats,
            areaStatsLoading: areaStatsLoading,
            areaStatsError: areaStatsError,
            canRunAnalysis: canRunAnalysis,
            chatExpanded: chatExpanded,
            chatInput: chatInput,
            chatMessages: chatMessages,
            workflow: workflow,
            reassignType: reassignType,
            checkedChoices: checkedChoices,
            getCatColor: getCatColor,
            getCatLabel: getCatLabel,
            formatSize: formatSize,
            availableForAnalysis: availableForAnalysis,
            availableTargetsForAnalysis: availableTargetsForAnalysis,
            switchBasemap: switchBasemap,
            toggleLayer: toggleLayer,
            removeLayer: removeLayer,
            zoomToLayer: zoomToLayer,
            zoomToResult: zoomToResult,
            handleCategoryUpload: handleCategoryUpload,
            skipUploadType: skipUploadType,
            onReassignType: onReassignType,
            finalizeUploadStep: finalizeUploadStep,
            uploadMoreData: uploadMoreData,
            runAISuggestedAnalysis: runAISuggestedAnalysis,
            runSelectedAnalysis: runSelectedAnalysis,
            runManualAnalysis: runManualAnalysis,
            toggleResultFile: toggleResultFile,
            refreshResults: refreshResults,
            removeResultFile: removeResultFile,
            clearAnalysisResults: clearAnalysisResults,
            clearAllUploads: clearAllUploads,
            toggleAreaStats: toggleAreaStats,
            downloadResult: downloadResult,
            runFullCrossDetect: runFullCrossDetect,
            interpretBatch: interpretBatch,
            removeBatch: removeBatch,
            sendChat: sendChat,
            sendAnalysisSummary: sendAnalysisSummary,
            exportAnalysisReport: exportAnalysisReport,
            fetchExportHistory: fetchExportHistory,
            downloadExportZip: downloadExportZip,
            downloadExportFile: downloadExportFile,
            interpretResult: interpretResult,
        };
    },
});
export default (await import('vue')).defineComponent({
    setup() {
        return {};
    },
});
; /* PartiallyEnd: #4569/main.vue */
