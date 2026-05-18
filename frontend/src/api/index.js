import axios from "axios";
const api = axios.create({ baseURL: "/api" });
api.interceptors.response.use((response) => response, (error) => {
    console.error("API Error:", error?.response?.data?.detail || error.message);
    return Promise.reject(error);
});
export const shpApi = {
    listFiles(category = "") {
        return api.get("/v1/shp/list", { params: { category } });
    },
    uploadMultiple(formData) {
        return api.post("/v1/shp/upload-multiple", formData, {
            headers: { "Content-Type": "multipart/form-data" },
        });
    },
    getGeoJson(filename, category = "") {
        return api.get("/v1/shp", { params: { filename, category } });
    },
    listComplete(category = "") {
        return api.get("/v1/shp/list-complete", { params: { category } });
    },
    deleteFile(filename, category = "") {
        return api.delete(`/v1/shp/delete/${filename}`, { params: { category } });
    },
    clearAll() {
        return api.delete("/v1/shp/clear-all-uploads");
    },
    queryFields(filename, fieldName, fieldValue, category = "") {
        return api.get("/v1/shp/query", {
            params: { filename, field_name: fieldName, field_value: fieldValue, category },
        });
    },
    fieldValues(filename, fieldName, category = "") {
        return api.get("/v1/shp/field-values", {
            params: { filename, field_name: fieldName, category },
        });
    },
    resolvePair(spaceA, spaceB) {
        return api.get("/v1/shp/resolve-pair", {
            params: { space_a: spaceA, space_b: spaceB },
        });
    },
};
export const qgisApi = {
    runAnalysis(payload) {
        return api.post("/v1/qgis/run", payload);
    },
    getStatus(taskId) {
        return api.get(`/v1/qgis/status/${taskId}`);
    },
    getAlgorithms() {
        return api.get("/v1/qgis/algorithms");
    },
    getResults() {
        return api.get("/v1/qgis/results");
    },
    getResultGeoJson(filename) {
        return api.get(`/v1/qgis/results/${filename}`);
    },
    runSync(payload) {
        return api.post("/v1/qgis/run-sync", payload);
    },
    clearResults() {
        return api.delete("/v1/qgis/results");
    },
    getAreaStats(filename) {
        return api.get(`/v1/qgis/results/${filename}/area-stats`);
    },
    downloadResult(filename) {
        return api.get(`/v1/qgis/results/${filename}/download`, { responseType: "blob" });
    },
    exportGeoJson(filename) {
        return api.get(`/v1/qgis/results/${filename}/export-geojson`, { responseType: "blob" });
    },
    runFullCrossDetect() {
        return api.post("/v1/qgis/full-cross-detect");
    },
    generateReport(payload) {
        return api.post("/v1/qgis/analysis-report", payload);
    },
    exportReport(payload) {
        return api.post("/v1/qgis/export-report", payload);
    },
    getExportHistory() {
        return api.get("/v1/qgis/export-history");
    },
    downloadExport(date, reportName) {
        return api.get("/v1/qgis/export-download", {
            params: { date, report_name: reportName },
            responseType: "blob",
        });
    },
};
export const qgisaiApi = {
    runAnalysis(payload) {
        return api.post("/v1/qgisai/run", payload);
    },
    getStatus(taskId) {
        return api.get(`/v1/qgisai/status/${taskId}`);
    },
    getAlgorithms() {
        return api.get("/v1/qgisai/algorithms");
    },
    getResults() {
        return api.get("/v1/qgisai/results");
    },
    getResultGeoJson(filename) {
        return api.get(`/v1/qgisai/results/${filename}`);
    },
    runSync(payload) {
        return api.post("/v1/qgisai/run-sync", payload);
    },
    clearResults() {
        return api.delete("/v1/qgisai/results");
    },
    getAreaStats(filename) {
        return api.get(`/v1/qgisai/results/${filename}/area-stats`);
    },
    downloadResult(filename) {
        return api.get(`/v1/qgisai/results/${filename}/download`, { responseType: "blob" });
    },
    exportGeoJson(filename) {
        return api.get(`/v1/qgisai/results/${filename}/export-geojson`, { responseType: "blob" });
    },
    runFullCrossDetect() {
        return api.post("/v1/qgisai/full-cross-detect");
    },
    generateReport(payload) {
        return api.post("/v1/qgisai/analysis-report", payload);
    },
    exportReport(payload) {
        return api.post("/v1/qgisai/export-report", payload);
    },
    getExportHistory() {
        return api.get("/v1/qgisai/export-history");
    },
    downloadExport(date, reportName) {
        return api.get("/v1/qgisai/export-download", {
            params: { date, report_name: reportName },
            responseType: "blob",
        });
    },
    agentChat(message, history) {
        return api.post("/v1/qgisai/agent-chat", { message, history }, { timeout: 310000 });
    },
};
export default api;
export const aiApi = {
    chat(message, context = "") {
        return api.post("/v1/ai/chat", { message, context }, { timeout: 130000 });
    },
    generateReportNarrative(reportJson) {
        return api.post("/v1/ai/generate-report", { report_json: reportJson }, { timeout: 130000 });
    },
};
