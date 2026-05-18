import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from "vue";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { shpApi, qgisaiApi as qgisApi } from "@/api";
import { ElMessage, ElMessageBox } from "element-plus";
const categories = [
    { key: "urban_space", label: "城镇空间", color: "#52c41a", description: "经济发展功能城市化拓展区" },
    { key: "agricultural_space", label: "农业空间", color: "#faad14", description: "农业生产功能优化区" },
    { key: "ecological_space", label: "生态空间", color: "#ff4d4f", description: "生态保护功能控制区" },
    { key: "urban_boundary", label: "城镇开发边界", color: "#722ed1", description: "城镇发展控制线" },
    { key: "farmland_redline", label: "永久基本农田保护红线", color: "#1890ff", description: "农业生产控制线" },
    { key: "ecological_redline", label: "生态保护红线", color: "#13c2c2", description: "生态保护控制线" },
];
const BASEMAP_TILES = {
    street: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
    satellite: "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
    topo: "https://webrd01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}",
};
const mapRef = ref();
const chatMsgsRef = ref();
const basemap = ref("street");
const panelPositions = reactive({
    upload: { left: 8, top: 8 },
    layers: { left: 296, top: 8 },
    export: { left: 776, top: 8 },
    results: { left: 1060, top: 8 },
});
function resetPanelPositions() {
    panelPositions.upload.left = 8;
    panelPositions.upload.top = 8;
    panelPositions.layers.left = 296;
    panelPositions.layers.top = 8;
    panelPositions.export.left = 776;
    panelPositions.export.top = 8;
    panelPositions.results.left = 1060;
    panelPositions.results.top = 8;
    ElMessage.success("面板位置已重置");
}
const panelWidths = reactive({
    upload: 280,
    layers: 200,
    export: 250,
    results: 400,
});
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
    dragOffset.value = { x: e.clientX - rect.left, y: e.clientY - rect.top };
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
const exportPanelExpanded = ref(true);
const resultsExpanded = ref(true);
const uploadingCat = ref("");
const isUploading = computed(() => uploadingCat.value !== "");
const layers = reactive([]);
const categoryCounters = reactive({});
const categoryFiles = reactive({});
const totalUploadedCount = computed(() => Object.values(categoryCounters).reduce((sum, n) => sum + n, 0));
const availableResults = reactive([]);
const availableBatches = reactive([]);
const resultLayerMap = new Map();
const resultLoading = ref(new Set());
const expandedStats = ref("");
const expandedExport = ref("");
const areaStats = reactive({});
const areaStatsLoading = ref("");
const areaStatsError = reactive({});
const chatCollapsed = ref(false);
const chatInput = ref("");
const chatLoading = ref(false);
const chatTimer = ref(null);
const chatElapsed = ref(0);
const chatMessages = reactive([]);
const exportHistory = reactive([]);
const categoryFilePaths = reactive({});
let map;
let resultPollTimer = null;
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
        if (chatMsgsRef.value)
            chatMsgsRef.value.scrollTop = chatMsgsRef.value.scrollHeight;
    });
}
function startChatTimer() {
    chatElapsed.value = 0;
    chatTimer.value = window.setInterval(() => { chatElapsed.value++; }, 1000);
}
function stopChatTimer() {
    if (chatTimer.value) {
        clearInterval(chatTimer.value);
        chatTimer.value = null;
    }
    chatElapsed.value = 0;
}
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
                const existingFiles = categoryFiles[cat.key] || [];
                categoryFiles[cat.key] = files.map((f) => {
                    const existing = existingFiles.find((e) => e.shpName.toLowerCase() === f.filename.toLowerCase());
                    return {
                        shpName: f.filename,
                        fileCount: 1,
                        layerId: existing?.layerId || existingLayerMap.get(`${cat.key}::${f.filename}`) || "",
                    };
                });
                for (const f of files) {
                    if (!layers.find(l => l.category === cat.key && l.filename === f.filename)) {
                        try {
                            const layer = await loadGeoJsonToMap(f.filename, cat.key, cat.color, f.filename);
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
    if (!rl) {
        const ok = await loadResultGeoJson(filename);
        if (!ok)
            return;
        rl = resultLayerMap.get(filename);
    }
    if (!rl) {
        ElMessage.warning("文件加载失败");
        return;
    }
    const source = map.getSource(rl.sourceId);
    const data = source?._data || map.style.sourceCaches?.[rl.sourceId]?._source?.data;
    if (!data?.features?.length) {
        ElMessage.warning("无法定位");
        return;
    }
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
    const existingFiles = categoryFiles[category] || [];
    const existingIndex = existingFiles.findIndex((f) => f.shpName.toLowerCase() === shpFileName);
    if (existingIndex >= 0) {
        const action = await ElMessageBox.confirm(`已存在同名文件 "${shpMainFiles[0].name}"，请选择操作：`, "文件已存在", { confirmButtonText: "覆盖", cancelButtonText: "取消", type: "warning", distinguishCancelAndClose: true }).catch((e) => e);
        if (action !== "confirm") {
            input.value = "";
            return;
        }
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
        if (existingIndex < 0) {
            if (!categoryCounters[category])
                categoryCounters[category] = 0;
            categoryCounters[category]++;
        }
        if (uploadRes.data?.warnings?.length > 0) {
            ElMessage.warning(`警告:\n${uploadRes.data.warnings.join('\n')}`);
        }
        const catObj = categories.find((c) => c.key === category);
        const displayName = `${catObj?.label || category}-${categoryCounters[category]}`;
        let layer;
        if (catObj) {
            layer = await loadGeoJsonToMap(shpMainFiles[0].name, category, catObj.color, displayName);
            layers.push(layer);
        }
        if (!categoryFiles[category])
            categoryFiles[category] = [];
        const entry = { shpName: shpMainFiles[0].name, fileCount: shpFiles.length, layerId: layer?.id || "" };
        if (existingIndex >= 0) {
            categoryFiles[category][existingIndex] = entry;
        }
        else {
            categoryFiles[category].push(entry);
        }
        await refreshCategoryPaths();
    }
    catch (err) {
        ElMessage.error(err?.message || "上传失败");
    }
    finally {
        uploadingCat.value = "";
        input.value = "";
    }
}
async function loadResultGeoJson(filename) {
    const m = ensureMap();
    try {
        const geoRes = await qgisApi.getResultGeoJson(filename);
        const geojson = geoRes.data;
        if (!geojson || !geojson.features) {
            ElMessage.warning(`${filename} 无数据`);
            return false;
        }
        const featureCount = geojson.features?.length || 0;
        if (featureCount === 0) {
            ElMessage.info(`${filename} 分析结果为空 (两个图层无空间重叠)`);
            const file = availableResults.find((f) => f.filename === filename);
            if (file) {
                file.loaded = true;
                file.visible = true;
                file.featureCount = 0;
            }
            return true;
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
            file.featureCount = featureCount;
        }
        return true;
    }
    catch (err) {
        console.error("[loadResultGeoJson]", filename, err);
        ElMessage.error(err?.response?.data?.detail || `加载 ${filename} 失败: ${err?.message || '未知错误'}`);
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
    }
    file.visible = on;
}
async function pollResults() {
    try {
        const res = await qgisApi.getResults();
        const groups = Array.isArray(res.data) ? res.data : [];
        if (!Array.isArray(groups))
            return;
        const oldVisible = new Map();
        for (const r of availableResults)
            oldVisible.set(r.filename, r.visible);
        const allFiles = [];
        const newBatches = [];
        for (const g of groups) {
            const batchFiles = (g.files || []).map((f) => ({
                filename: f.filename,
                size: f.size || 0,
                modifiedTime: f.modified_time || "",
                loaded: resultLayerMap.has(f.filename),
                visible: resultLayerMap.has(f.filename) ? (oldVisible.get(f.filename) ?? false) : false,
                featureCount: undefined,
            }));
            for (const file of batchFiles) {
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
            newBatches.push({
                batch_id: g.batch_id || "",
                run_type: g.run_type || "",
                label: g.label || "",
                timestamp: g.timestamp || "",
                files: batchFiles,
            });
            allFiles.push(...batchFiles);
        }
        availableResults.splice(0, availableResults.length, ...allFiles);
        availableBatches.splice(0, availableBatches.length, ...newBatches);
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
    for (let i = availableBatches.length - 1; i >= 0; i--) {
        const bi = availableBatches[i].files.findIndex((f) => f.filename === filename);
        if (bi >= 0) {
            availableBatches[i].files.splice(bi, 1);
            if (availableBatches[i].files.length === 0)
                availableBatches.splice(i, 1);
        }
    }
}
async function clearAnalysisResults() {
    try {
        await qgisApi.clearResults();
    }
    catch { }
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
    availableBatches.splice(0);
    expandedStats.value = "";
    for (const k of Object.keys(areaStats))
        delete areaStats[k];
    for (const k of Object.keys(areaStatsError))
        delete areaStatsError[k];
}
async function clearAllUploads() {
    try {
        await ElMessageBox.confirm("将删除所有已上传数据和分析结果！此操作不可撤销，确定继续？", "警告", { confirmButtonText: "确定", cancelButtonText: "取消", type: "warning" });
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
        ElMessage.success("已清除所有数据");
    }
    catch {
        ElMessage.warning("后端清理失败，前端已清理");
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
            triggerDownload(blob, filename.replace(".shp", ".geojson"));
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
async function sendChat() {
    const msg = chatInput.value.trim();
    if (!msg)
        return;
    chatInput.value = "";
    chatLoading.value = true;
    chatMessages.push({ role: "user", content: msg });
    await nextTick();
    if (chatMsgsRef.value)
        chatMsgsRef.value.scrollTop = chatMsgsRef.value.scrollHeight;
    startChatTimer();
    try {
        const history = chatMessages.slice(0, -1).map(m => ({ role: m.role, content: m.content }));
        const res = await qgisApi.agentChat(msg, history);
        pushChatMsg("assistant", res.data.reply);
        const calls = res.data.function_calls || [];
        if (calls.includes("run_full_cross_detect") || calls.includes("run_pair_analysis")) {
            await pollResults();
            ElMessage.success("分析结果已更新");
        }
        if (calls.includes("clear_uploaded_data")) {
            for (const l of [...layers])
                removeLayer(l);
            for (const k of Object.keys(categoryFilePaths))
                delete categoryFilePaths[k];
            for (const k of Object.keys(categoryCounters))
                delete categoryCounters[k];
            for (const k of Object.keys(categoryFiles))
                delete categoryFiles[k];
            await clearAnalysisResults();
            ElMessage.success("数据已清除");
        }
        if (calls.includes("export_report")) {
            await fetchExportHistory();
            ElMessage.success("报告已导出");
        }
    }
    catch (err) {
        const detail = err?.code === "ECONNABORTED" ? "请求超时" : (err?.response?.data?.detail || err?.message || "未知错误");
        pushChatMsg("assistant", `抱歉，服务暂时不可用：${detail}`);
    }
    finally {
        stopChatTimer();
        chatLoading.value = false;
    }
}
async function fetchExportHistory() {
    try {
        const res = await qgisApi.getExportHistory();
        exportHistory.splice(0, exportHistory.length);
        for (const item of res.data.history || [])
            exportHistory.push(item);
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
    const url = `/api/v1/qgisai/export-download-file?date=${encodeURIComponent(date)}&report_name=${encodeURIComponent(reportName)}&filename=${encodeURIComponent(filename)}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}
onMounted(async () => {
    initMap();
    await refreshCategoryPaths();
    pollResults();
    fetchExportHistory();
    resultPollTimer = window.setInterval(pollResults, 30000);
});
onUnmounted(() => {
    if (resultPollTimer)
        clearInterval(resultPollTimer);
    if (chatTimer.value)
        clearInterval(chatTimer.value);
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
    ...{ style: ({ paddingBottom: __VLS_ctx.chatCollapsed ? '36px' : '380px' }) },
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
    __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
        ...{ class: "section-desc" },
    });
    for (const [cat] of __VLS_getVForSourceType((__VLS_ctx.categories))) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            key: (cat.key),
            ...{ class: "category-card" },
        });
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
        if (__VLS_ctx.categoryCounters[cat.key]) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "cat-counter" },
            });
            (__VLS_ctx.categoryCounters[cat.key]);
        }
        const __VLS_28 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_29 = __VLS_asFunctionalComponent(__VLS_28, new __VLS_28({
            size: "small",
            ...{ class: "upload-btn" },
            disabled: (__VLS_ctx.uploadingCat === cat.key),
            loading: (__VLS_ctx.uploadingCat === cat.key),
        }));
        const __VLS_30 = __VLS_29({
            size: "small",
            ...{ class: "upload-btn" },
            disabled: (__VLS_ctx.uploadingCat === cat.key),
            loading: (__VLS_ctx.uploadingCat === cat.key),
        }, ...__VLS_functionalComponentArgsRest(__VLS_29));
        __VLS_31.slots.default;
        __VLS_asFunctionalElement(__VLS_intrinsicElements.input)({
            ...{ onChange: ((e) => __VLS_ctx.handleCategoryUpload(e, cat.key)) },
            type: "file",
            accept: ".shp,.shx,.dbf,.prj,.sbn,.sbx,.xml,.cpg",
            multiple: true,
            ...{ class: "file-input-overlay" },
        });
        var __VLS_31;
        if (__VLS_ctx.categoryFiles[cat.key]?.length) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "cat-files" },
            });
            for (const [f, i] of __VLS_getVForSourceType((__VLS_ctx.categoryFiles[cat.key]))) {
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
    }
    if (__VLS_ctx.totalUploadedCount > 0) {
        const __VLS_32 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_33 = __VLS_asFunctionalComponent(__VLS_32, new __VLS_32({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }));
        const __VLS_34 = __VLS_33({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            ...{ style: {} },
            disabled: (__VLS_ctx.isUploading),
        }, ...__VLS_functionalComponentArgsRest(__VLS_33));
        let __VLS_36;
        let __VLS_37;
        let __VLS_38;
        const __VLS_39 = {
            onClick: (__VLS_ctx.clearAllUploads)
        };
        __VLS_35.slots.default;
        (__VLS_ctx.totalUploadedCount);
        var __VLS_35;
    }
    else {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.p, __VLS_intrinsicElements.p)({
            ...{ class: "upload-note" },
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
        const __VLS_40 = {}.ElSwitch;
        /** @type {[typeof __VLS_components.ElSwitch, typeof __VLS_components.elSwitch, ]} */ ;
        // @ts-ignore
        const __VLS_41 = __VLS_asFunctionalComponent(__VLS_40, new __VLS_40({
            ...{ 'onChange': {} },
            modelValue: (layer.visible),
            size: "small",
        }));
        const __VLS_42 = __VLS_41({
            ...{ 'onChange': {} },
            modelValue: (layer.visible),
            size: "small",
        }, ...__VLS_functionalComponentArgsRest(__VLS_41));
        let __VLS_44;
        let __VLS_45;
        let __VLS_46;
        const __VLS_47 = {
            onChange: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.toggleLayer(layer);
            }
        };
        var __VLS_43;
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
        const __VLS_48 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_49 = __VLS_asFunctionalComponent(__VLS_48, new __VLS_48({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            text: true,
            title: "定位到图层",
        }));
        const __VLS_50 = __VLS_49({
            ...{ 'onClick': {} },
            size: "small",
            type: "primary",
            text: true,
            title: "定位到图层",
        }, ...__VLS_functionalComponentArgsRest(__VLS_49));
        let __VLS_52;
        let __VLS_53;
        let __VLS_54;
        const __VLS_55 = {
            onClick: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.zoomToLayer(layer);
            }
        };
        __VLS_51.slots.default;
        var __VLS_51;
        const __VLS_56 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_57 = __VLS_asFunctionalComponent(__VLS_56, new __VLS_56({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            text: true,
        }));
        const __VLS_58 = __VLS_57({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            text: true,
        }, ...__VLS_functionalComponentArgsRest(__VLS_57));
        let __VLS_60;
        let __VLS_61;
        let __VLS_62;
        const __VLS_63 = {
            onClick: (...[$event]) => {
                if (!(__VLS_ctx.layersExpanded))
                    return;
                __VLS_ctx.removeLayer(layer);
            }
        };
        __VLS_59.slots.default;
        var __VLS_59;
    }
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
    const __VLS_64 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_65 = __VLS_asFunctionalComponent(__VLS_64, new __VLS_64({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "info",
        ...{ style: {} },
    }));
    const __VLS_66 = __VLS_65({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "info",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_65));
    let __VLS_68;
    let __VLS_69;
    let __VLS_70;
    const __VLS_71 = {
        onClick: (__VLS_ctx.fetchExportHistory)
    };
    __VLS_67.slots.default;
    var __VLS_67;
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
                    const __VLS_72 = {}.ElButton;
                    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                    // @ts-ignore
                    const __VLS_73 = __VLS_asFunctionalComponent(__VLS_72, new __VLS_72({
                        ...{ 'onClick': {} },
                        size: "small",
                        text: true,
                        type: "primary",
                    }));
                    const __VLS_74 = __VLS_73({
                        ...{ 'onClick': {} },
                        size: "small",
                        text: true,
                        type: "primary",
                    }, ...__VLS_functionalComponentArgsRest(__VLS_73));
                    let __VLS_76;
                    let __VLS_77;
                    let __VLS_78;
                    const __VLS_79 = {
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
                    __VLS_75.slots.default;
                    var __VLS_75;
                }
                const __VLS_80 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_81 = __VLS_asFunctionalComponent(__VLS_80, new __VLS_80({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                    plain: true,
                    ...{ style: {} },
                }));
                const __VLS_82 = __VLS_81({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "primary",
                    plain: true,
                    ...{ style: {} },
                }, ...__VLS_functionalComponentArgsRest(__VLS_81));
                let __VLS_84;
                let __VLS_85;
                let __VLS_86;
                const __VLS_87 = {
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
                __VLS_83.slots.default;
                var __VLS_83;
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
    const __VLS_88 = {}.ElButton;
    /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
    // @ts-ignore
    const __VLS_89 = __VLS_asFunctionalComponent(__VLS_88, new __VLS_88({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "warning",
        ...{ style: {} },
    }));
    const __VLS_90 = __VLS_89({
        ...{ 'onClick': {} },
        size: "small",
        text: true,
        type: "warning",
        ...{ style: {} },
    }, ...__VLS_functionalComponentArgsRest(__VLS_89));
    let __VLS_92;
    let __VLS_93;
    let __VLS_94;
    const __VLS_95 = {
        onClick: (__VLS_ctx.refreshResults)
    };
    __VLS_91.slots.default;
    var __VLS_91;
    if (__VLS_ctx.availableBatches.length === 0) {
        __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
            ...{ class: "empty-hint" },
        });
    }
    else {
        for (const [batch] of __VLS_getVForSourceType((__VLS_ctx.availableBatches))) {
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                key: (batch.batch_id),
                ...{ class: "batch-group" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
                ...{ class: "batch-header" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-icon" },
            });
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-label" },
            });
            (batch.label);
            __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                ...{ class: "batch-count" },
            });
            (batch.files.length);
            for (const [file] of __VLS_getVForSourceType((batch.files))) {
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
                            if (!!(__VLS_ctx.availableBatches.length === 0))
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
                const __VLS_96 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_97 = __VLS_asFunctionalComponent(__VLS_96, new __VLS_96({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "success",
                    title: "面积统计",
                }));
                const __VLS_98 = __VLS_97({
                    ...{ 'onClick': {} },
                    size: "small",
                    text: true,
                    type: "success",
                    title: "面积统计",
                }, ...__VLS_functionalComponentArgsRest(__VLS_97));
                let __VLS_100;
                let __VLS_101;
                let __VLS_102;
                const __VLS_103 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(__VLS_ctx.availableBatches.length === 0))
                            return;
                        __VLS_ctx.toggleAreaStats(file.filename);
                    }
                };
                __VLS_99.slots.default;
                (__VLS_ctx.expandedStats === file.filename ? '收起' : '查看');
                var __VLS_99;
                if (__VLS_ctx.resultLoading.has(file.filename)) {
                    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
                        ...{ class: "result-loading" },
                    });
                }
                else {
                    const __VLS_104 = {}.ElCheckbox;
                    /** @type {[typeof __VLS_components.ElCheckbox, typeof __VLS_components.elCheckbox, ]} */ ;
                    // @ts-ignore
                    const __VLS_105 = __VLS_asFunctionalComponent(__VLS_104, new __VLS_104({
                        ...{ 'onChange': {} },
                        modelValue: (file.visible),
                        size: "small",
                    }));
                    const __VLS_106 = __VLS_105({
                        ...{ 'onChange': {} },
                        modelValue: (file.visible),
                        size: "small",
                    }, ...__VLS_functionalComponentArgsRest(__VLS_105));
                    let __VLS_108;
                    let __VLS_109;
                    let __VLS_110;
                    const __VLS_111 = {
                        onChange: ((val) => __VLS_ctx.toggleResultFile(file, val))
                    };
                    var __VLS_107;
                }
                const __VLS_112 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_113 = __VLS_asFunctionalComponent(__VLS_112, new __VLS_112({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载SHP",
                }));
                const __VLS_114 = __VLS_113({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载SHP",
                }, ...__VLS_functionalComponentArgsRest(__VLS_113));
                let __VLS_116;
                let __VLS_117;
                let __VLS_118;
                const __VLS_119 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(__VLS_ctx.availableBatches.length === 0))
                            return;
                        __VLS_ctx.downloadResult(file.filename, 'shp');
                    }
                };
                __VLS_115.slots.default;
                var __VLS_115;
                const __VLS_120 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_121 = __VLS_asFunctionalComponent(__VLS_120, new __VLS_120({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载GeoJSON",
                }));
                const __VLS_122 = __VLS_121({
                    ...{ 'onClick': {} },
                    ...{ class: "download-btn-small" },
                    size: "small",
                    text: true,
                    type: "info",
                    title: "下载GeoJSON",
                }, ...__VLS_functionalComponentArgsRest(__VLS_121));
                let __VLS_124;
                let __VLS_125;
                let __VLS_126;
                const __VLS_127 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(__VLS_ctx.availableBatches.length === 0))
                            return;
                        __VLS_ctx.downloadResult(file.filename, 'geojson');
                    }
                };
                __VLS_123.slots.default;
                var __VLS_123;
                const __VLS_128 = {}.ElButton;
                /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
                // @ts-ignore
                const __VLS_129 = __VLS_asFunctionalComponent(__VLS_128, new __VLS_128({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }));
                const __VLS_130 = __VLS_129({
                    ...{ 'onClick': {} },
                    size: "small",
                    type: "danger",
                    text: true,
                }, ...__VLS_functionalComponentArgsRest(__VLS_129));
                let __VLS_132;
                let __VLS_133;
                let __VLS_134;
                const __VLS_135 = {
                    onClick: (...[$event]) => {
                        if (!(__VLS_ctx.resultsExpanded))
                            return;
                        if (!!(__VLS_ctx.availableBatches.length === 0))
                            return;
                        __VLS_ctx.removeResultFile(file.filename);
                    }
                };
                __VLS_131.slots.default;
                var __VLS_131;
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
        const __VLS_136 = {}.ElButton;
        /** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
        // @ts-ignore
        const __VLS_137 = __VLS_asFunctionalComponent(__VLS_136, new __VLS_136({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            plain: true,
            ...{ style: {} },
        }));
        const __VLS_138 = __VLS_137({
            ...{ 'onClick': {} },
            size: "small",
            type: "danger",
            plain: true,
            ...{ style: {} },
        }, ...__VLS_functionalComponentArgsRest(__VLS_137));
        let __VLS_140;
        let __VLS_141;
        let __VLS_142;
        const __VLS_143 = {
            onClick: (__VLS_ctx.clearAnalysisResults)
        };
        __VLS_139.slots.default;
        var __VLS_139;
    }
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "chat-bar" },
    ...{ class: ({ collapsed: __VLS_ctx.chatCollapsed }) },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ onClick: (...[$event]) => {
            __VLS_ctx.chatCollapsed = !__VLS_ctx.chatCollapsed;
        } },
    ...{ class: "chat-bar-header" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
    ...{ class: "chat-bar-title" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
    ...{ class: "chat-bar-toggle" },
});
(__VLS_ctx.chatCollapsed ? '展开' : '收起');
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "chat-bar-body" },
});
__VLS_asFunctionalDirective(__VLS_directives.vShow)(null, { ...__VLS_directiveBindingRestFields, value: (!__VLS_ctx.chatCollapsed) }, null, null);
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
if (__VLS_ctx.chatLoading) {
    __VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
        ...{ class: "chat-loading-line" },
    });
    __VLS_asFunctionalElement(__VLS_intrinsicElements.span, __VLS_intrinsicElements.span)({
        ...{ class: "chat-loading-spinner" },
    });
    (__VLS_ctx.chatElapsed);
}
__VLS_asFunctionalElement(__VLS_intrinsicElements.div, __VLS_intrinsicElements.div)({
    ...{ class: "chat-input-row" },
});
__VLS_asFunctionalElement(__VLS_intrinsicElements.input)({
    ...{ onKeyup: (__VLS_ctx.sendChat) },
    ...{ class: "chat-input" },
    placeholder: "描述您的分析需求...",
});
(__VLS_ctx.chatInput);
const __VLS_144 = {}.ElButton;
/** @type {[typeof __VLS_components.ElButton, typeof __VLS_components.elButton, typeof __VLS_components.ElButton, typeof __VLS_components.elButton, ]} */ ;
// @ts-ignore
const __VLS_145 = __VLS_asFunctionalComponent(__VLS_144, new __VLS_144({
    ...{ 'onClick': {} },
    size: "small",
    type: "primary",
    disabled: (!__VLS_ctx.chatInput.trim() || __VLS_ctx.chatLoading),
    loading: (__VLS_ctx.chatLoading),
}));
const __VLS_146 = __VLS_145({
    ...{ 'onClick': {} },
    size: "small",
    type: "primary",
    disabled: (!__VLS_ctx.chatInput.trim() || __VLS_ctx.chatLoading),
    loading: (__VLS_ctx.chatLoading),
}, ...__VLS_functionalComponentArgsRest(__VLS_145));
let __VLS_148;
let __VLS_149;
let __VLS_150;
const __VLS_151 = {
    onClick: (__VLS_ctx.sendChat)
};
__VLS_147.slots.default;
var __VLS_147;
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
/** @type {__VLS_StyleScopedClasses['category-card']} */ ;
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
/** @type {__VLS_StyleScopedClasses['upload-note']} */ ;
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
/** @type {__VLS_StyleScopedClasses['batch-group']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-header']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-icon']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-label']} */ ;
/** @type {__VLS_StyleScopedClasses['batch-count']} */ ;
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
/** @type {__VLS_StyleScopedClasses['collapsed']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-header']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-title']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-toggle']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-bar-body']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-messages']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-empty']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-msg-text']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-loading-line']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-loading-spinner']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-input-row']} */ ;
/** @type {__VLS_StyleScopedClasses['chat-input']} */ ;
var __VLS_dollars;
const __VLS_self = (await import('vue')).defineComponent({
    setup() {
        return {
            categories: categories,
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
            exportPanelExpanded: exportPanelExpanded,
            resultsExpanded: resultsExpanded,
            uploadingCat: uploadingCat,
            isUploading: isUploading,
            layers: layers,
            categoryCounters: categoryCounters,
            categoryFiles: categoryFiles,
            totalUploadedCount: totalUploadedCount,
            availableBatches: availableBatches,
            resultLoading: resultLoading,
            expandedStats: expandedStats,
            expandedExport: expandedExport,
            areaStats: areaStats,
            areaStatsLoading: areaStatsLoading,
            areaStatsError: areaStatsError,
            chatCollapsed: chatCollapsed,
            chatInput: chatInput,
            chatLoading: chatLoading,
            chatElapsed: chatElapsed,
            chatMessages: chatMessages,
            exportHistory: exportHistory,
            formatSize: formatSize,
            switchBasemap: switchBasemap,
            toggleLayer: toggleLayer,
            removeLayer: removeLayer,
            zoomToLayer: zoomToLayer,
            zoomToResult: zoomToResult,
            handleCategoryUpload: handleCategoryUpload,
            toggleResultFile: toggleResultFile,
            refreshResults: refreshResults,
            removeResultFile: removeResultFile,
            clearAnalysisResults: clearAnalysisResults,
            clearAllUploads: clearAllUploads,
            toggleAreaStats: toggleAreaStats,
            downloadResult: downloadResult,
            sendChat: sendChat,
            fetchExportHistory: fetchExportHistory,
            downloadExportZip: downloadExportZip,
            downloadExportFile: downloadExportFile,
        };
    },
});
export default (await import('vue')).defineComponent({
    setup() {
        return {};
    },
});
; /* PartiallyEnd: #4569/main.vue */
