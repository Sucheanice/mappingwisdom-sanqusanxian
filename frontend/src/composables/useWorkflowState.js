import { ref, reactive, computed } from "vue";
const CATEGORY_KEYWORDS = {
    urban_space: ["城镇空间", "城镇", "建设空间", "城镇化", "城市"],
    agricultural_space: ["农业空间", "农业", "农业生产"],
    ecological_space: ["生态空间", "生态功能"],
    urban_boundary: ["城镇开发边界", "开发边界", "城镇边界"],
    farmland_redline: ["永久基本农田", "基本农田", "农保", "耕地红线"],
    ecological_redline: ["生态保护红线", "生态红线", "生态线"],
};
const CATEGORY_KEY_MAP = {
    urban_space: "城镇空间",
    agricultural_space: "农业空间",
    ecological_space: "生态空间",
    urban_boundary: "城镇开发边界",
    farmland_redline: "永久基本农田保护红线",
    ecological_redline: "生态保护红线",
};
const ERROR_MESSAGES = {
    "NO_DATA": () => "尚未上传任何数据，请先上传至少一类空间数据。",
    "SINGLE_CATEGORY": () => "目前仅有一类数据，可进行面积统计。如需冲突检测，请继续上传其他类型数据。",
    "ANALYSIS_FAILED": (ctx) => {
        const detail = ctx?.detail || "未知错误";
        return `空间分析失败：${detail}。请检查数据完整性后重试。`;
    },
    "QGIS_ERROR": (ctx) => {
        const algo = ctx?.algorithm || "分析";
        return `QGIS ${algo} 执行出错，可能因几何拓扑问题导致。建议检查数据质量。`;
    },
    "UPLOAD_FAILED": (ctx) => {
        const cat = ctx?.category || "数据";
        return `上传${cat}失败，请确认选择了完整的 SHP 文件集（.shp/.shx/.dbf/.prj）。`;
    },
    "NO_INTERSECTION": () => "分析完成，但所选图层间无重叠区域。请检查数据是否在同一地理范围内。",
    "GENERIC": (ctx) => {
        return ctx?.detail || "操作异常，请稍后重试。";
    },
};
const GUIDANCE_TEMPLATES = {
    INTENT_PARSING: () => "您好！我是三区三线空间分析助手。请告诉我您想分析什么？\n例如：\n" +
        '• "我想检测城镇空间和生态红线的冲突"\n' +
        '• "城镇开发边界有没有侵占永久基本农田"\n' +
        '• "农业空间和生态保护红线有重叠吗"\n' +
        '• "看看生态空间里有哪些城镇空间的用地"\n' +
        '• "统计城镇空间的面积"\n' +
        '• "永久基本农田和农业空间各有多少面积"\n' +
        '• "分析城镇空间、农业空间和生态空间三者的全交叉冲突"',
    WAITING_UPLOAD: (ctx) => {
        const current = ctx?.currentType || "数据";
        const pending = ctx?.pendingTypes || [];
        let msg = `请上传【${current}】的 SHP 数据（可一次性选择多个 .shp 及其关联文件）。`;
        if (pending.length > 0) {
            msg += `\n\n后续还需上传：${pending.join("、")}。您也可以跳过某类数据不上传。`;
        }
        return msg;
    },
    ALL_UPLOADED: (ctx) => {
        const list = ctx?.uploadedList || [];
        if (list.length === 0)
            return "数据接收完毕。";
        const summary = list.map((c) => `${c.categoryLabel}（${c.totalFeatures}个斑块，来自${c.fileCount}个文件）`).join("；");
        let msg = `数据接收完毕：${summary}。`;
        if (list.length >= 2) {
            msg += "\n\n您可以进行冲突检测或面积统计。";
        }
        else {
            msg += "\n\n目前仅一类数据，只能进行面积统计。如需冲突检测，请继续上传其他类型数据。";
        }
        return msg;
    },
    ANALYZING: (ctx) => {
        const desc = ctx?.analysisDesc || "空间分析";
        return `正在执行${desc}，预计需要 5-30 秒，请稍候...`;
    },
    DONE: (ctx) => {
        const desc = ctx?.analysisDesc || "分析";
        const conflictCount = ctx?.conflictCount;
        const overlapArea = ctx?.overlapArea;
        let msg = `${desc}完成。`;
        if (conflictCount !== undefined && overlapArea !== undefined) {
            msg += `\n\n发现 ${conflictCount} 处冲突斑块，总重叠面积 ${overlapArea} km²。`;
        }
        msg += "\n\n您可以查看详细报告，或导出结果。";
        return msg;
    },
    ERROR: (ctx) => {
        return ctx?.errorMessage || "操作发生错误，请重试。";
    },
};
export function useWorkflowState() {
    const state = ref("INTENT_PARSING");
    const uploadedCategories = reactive({});
    const pendingTypes = ref([]);
    const currentUploadType = ref("");
    const pendingAnalysis = ref([]);
    const confirmedAnalysis = ref(null);
    const lastError = ref(null);
    const manualOverride = ref(false);
    const uploadedCount = computed(() => Object.keys(uploadedCategories).length);
    const uploadedLabels = computed(() => Object.values(uploadedCategories).map((c) => c.categoryLabel));
    const canDoConflictDetect = computed(() => uploadedCount.value >= 2);
    const canDoAreaStats = computed(() => uploadedCount.value >= 1);
    function transition(newState) {
        state.value = newState;
        lastError.value = null;
    }
    function parseIntent(userMessage) {
        const matched = [];
        for (const [key, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
            for (const kw of keywords) {
                if (userMessage.includes(kw)) {
                    if (!matched.includes(key))
                        matched.push(key);
                    break;
                }
            }
        }
        if (matched.length === 0) {
            return Object.keys(CATEGORY_KEYWORDS);
        }
        return matched;
    }
    function parseAnalysisIntent(userMessage) {
        const types = [];
        if (userMessage.includes("冲突") || userMessage.includes("交叉") || userMessage.includes("重叠")) {
            types.push("conflict_detect");
        }
        if (userMessage.includes("面积") || userMessage.includes("统计")) {
            types.push("area_stats");
        }
        if (userMessage.includes("全交") || userMessage.includes("全检")) {
            types.push("full_cross_detect");
        }
        if (types.length === 0) {
            types.push("conflict_detect");
        }
        return types;
    }
    function startUploadFlow(matchedTypes) {
        transition("WAITING_UPLOAD");
        pendingTypes.value = [...matchedTypes];
        currentUploadType.value = matchedTypes[0];
        return GUIDANCE_TEMPLATES["WAITING_UPLOAD"]({
            currentType: CATEGORY_KEY_MAP[currentUploadType.value] || currentUploadType.value,
            pendingTypes: matchedTypes.slice(1).map((k) => CATEGORY_KEY_MAP[k] || k),
        });
    }
    function addUploadedCategory(categoryKey, categoryLabel, files, totalFeatures) {
        uploadedCategories[categoryKey] = {
            categoryKey,
            categoryLabel,
            fileCount: files.reduce((s, f) => s + f.fileCount, 0),
            totalFeatures,
            filenames: files.map((f) => f.shpName),
        };
    }
    function nextUploadType() {
        const idx = pendingTypes.value.indexOf(currentUploadType.value);
        if (idx >= 0 && idx < pendingTypes.value.length - 1) {
            currentUploadType.value = pendingTypes.value[idx + 1];
            return currentUploadType.value;
        }
        return null;
    }
    function skipCurrentType() {
        pendingTypes.value = pendingTypes.value.filter((t) => t !== currentUploadType.value);
        if (pendingTypes.value.length > 0) {
            currentUploadType.value = pendingTypes.value[0];
            return currentUploadType.value;
        }
        return null;
    }
    function changeCategory(currentKey, newKey) {
        const idx = pendingTypes.value.indexOf(currentKey);
        if (idx >= 0) {
            pendingTypes.value[idx] = newKey;
        }
        currentUploadType.value = newKey;
    }
    function finalizeUpload() {
        if (uploadedCount.value === 0) {
            transition("INTENT_PARSING");
            return "未检测到已上传数据，请重新开始。";
        }
        transition("ALL_UPLOADED");
        const list = Object.values(uploadedCategories).map((c) => ({
            categoryLabel: c.categoryLabel,
            totalFeatures: c.totalFeatures,
            fileCount: c.fileCount,
        }));
        return GUIDANCE_TEMPLATES["ALL_UPLOADED"]({ uploadedList: list });
    }
    function getGuidanceForCurrentState(extraCtx) {
        const currentState = state.value;
        if (currentState === "WAITING_UPLOAD") {
            return GUIDANCE_TEMPLATES[currentState]({
                currentType: CATEGORY_KEY_MAP[currentUploadType.value] || currentUploadType.value,
                pendingTypes: pendingTypes.value
                    .filter((t) => t !== currentUploadType.value)
                    .map((k) => CATEGORY_KEY_MAP[k] || k),
            });
        }
        if (currentState === "ALL_UPLOADED") {
            const list = Object.values(uploadedCategories).map((c) => ({
                categoryLabel: c.categoryLabel,
                totalFeatures: c.totalFeatures,
                fileCount: c.fileCount,
            }));
            return GUIDANCE_TEMPLATES[currentState]({ uploadedList: list });
        }
        if (currentState === "ERROR" && lastError.value) {
            return GUIDANCE_TEMPLATES["ERROR"]({ errorMessage: lastError.value.message });
        }
        return GUIDANCE_TEMPLATES[currentState](extraCtx || {});
    }
    function setError(code, ctx) {
        transition("ERROR");
        const formatter = ERROR_MESSAGES[code] || ERROR_MESSAGES["GENERIC"];
        const message = formatter(ctx);
        lastError.value = { code, message, severity: code === "NO_DATA" ? "warning" : "error" };
        return message;
    }
    function recoverFromError() {
        const uploaded = Object.keys(uploadedCategories).length;
        if (uploaded === 0) {
            transition("INTENT_PARSING");
        }
        else if (pendingTypes.value.length > 0) {
            transition("WAITING_UPLOAD");
        }
        else if (uploaded >= 1) {
            transition("ALL_UPLOADED");
        }
        else {
            transition("INTENT_PARSING");
        }
    }
    function startAnalyzing(description) {
        transition("ANALYZING");
        return GUIDANCE_TEMPLATES["ANALYZING"]({ analysisDesc: description });
    }
    function finishAnalyzing(result) {
        transition("DONE");
        return GUIDANCE_TEMPLATES["DONE"]({
            analysisDesc: result.description,
            conflictCount: result.conflictCount,
            overlapArea: result.overlapArea,
        });
    }
    function reset() {
        state.value = "INTENT_PARSING";
        pendingTypes.value = [];
        currentUploadType.value = "";
        pendingAnalysis.value = [];
        confirmedAnalysis.value = null;
        lastError.value = null;
        Object.keys(uploadedCategories).forEach((k) => delete uploadedCategories[k]);
        manualOverride.value = false;
    }
    function removeUploadedCategory(categoryKey) {
        delete uploadedCategories[categoryKey];
        if (uploadedCount.value === 0) {
            transition("INTENT_PARSING");
        }
    }
    function suggestAnalysisChoices() {
        const catKeys = Object.keys(uploadedCategories);
        const choices = [];
        if (catKeys.length >= 1) {
            choices.push({ type: "area_stats", label: "单类面积统计" });
        }
        if (catKeys.length >= 2) {
            for (let i = 0; i < catKeys.length; i++) {
                for (let j = i + 1; j < catKeys.length; j++) {
                    choices.push({
                        type: "conflict_detect",
                        label: `${CATEGORY_KEY_MAP[catKeys[i]]} × ${CATEGORY_KEY_MAP[catKeys[j]]} 冲突检测`,
                        sourceKey: catKeys[i],
                        targetKey: catKeys[j],
                        algorithm: "intersection",
                    });
                }
            }
        }
        if (catKeys.length >= 3) {
            choices.push({
                type: "full_cross_detect",
                label: `${catKeys.length} 类全交叉冲突检测`,
            });
        }
        return choices;
    }
    return {
        state,
        uploadedCategories,
        uploadedCount,
        uploadedLabels,
        canDoConflictDetect,
        canDoAreaStats,
        pendingTypes,
        currentUploadType,
        pendingAnalysis,
        confirmedAnalysis,
        lastError,
        manualOverride,
        transition,
        parseIntent,
        startUploadFlow,
        addUploadedCategory,
        nextUploadType,
        skipCurrentType,
        changeCategory,
        finalizeUpload,
        getGuidanceForCurrentState,
        setError,
        recoverFromError,
        startAnalyzing,
        finishAnalyzing,
        suggestAnalysisChoices,
        reset,
        removeUploadedCategory,
    };
}
