from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
import httpx
import json

from app.core.config import settings

router = APIRouter()


class ChatRequest(BaseModel):
    message: str
    context: str = ""


class ChatResponse(BaseModel):
    reply: str


class ReportNarrativeRequest(BaseModel):
    report_json: dict


@router.post("/chat", response_model=ChatResponse)
async def chat(request: ChatRequest):
    try:
        messages = [
            {"role": "system", "content": "你是一个国土空间规划分析助手。用简洁专业的中文回答用户问题。不要过度解释，直接给出结论。"}
        ]
        if request.context:
            messages.append({"role": "user", "content": f"当前分析数据：\n{request.context}"})
        messages.append({"role": "user", "content": request.message})

        payload = {
            "model": settings.LM_STUDIO_MODEL,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": -1,
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                f"{settings.LM_STUDIO_BASE_URL}/chat/completions",
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
            reply = data["choices"][0]["message"]["content"] or ""
            return ChatResponse(reply=reply)

    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"AI 服务请求失败: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 对话失败: {str(e)}")


@router.post("/generate-report")
async def generate_report_narrative(request: ReportNarrativeRequest):
    """将结构化报告 JSON 转换为 LLM 自然语言叙述"""
    report = request.report_json

    summary_table = report.get("chapter_3_conflict_results", {}).get("summary_table", [])
    summary_text = json.dumps(summary_table, ensure_ascii=False, indent=2)

    conclusions = report.get("chapter_5_compliance_conclusion", {}).get("conclusions", [])
    conclusion_text = json.dumps(conclusions, ensure_ascii=False, indent=2)

    prompt = f"""请根据以下三区三线冲突检测数据，生成一份简洁专业的分析报告（200字以内）。

**冲突检测结果汇总：**
{summary_text}

**合规审查结论：**
{conclusion_text}

请用中文撰写，包含以下内容：
1. 总体冲突情况概述
2. 关键冲突数据
3. 合规性判定结论
4. 简要建议"""

    try:
        messages = [
            {"role": "system", "content": "你是一个国土空间规划专业分析师。输出简洁、专业、有据的中文分析报告。"},
            {"role": "user", "content": prompt},
        ]

        payload = {
            "model": settings.LM_STUDIO_MODEL,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": -1,
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                f"{settings.LM_STUDIO_BASE_URL}/chat/completions",
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
            narrative = data["choices"][0]["message"]["content"] or ""

        return {"success": True, "narrative": narrative}

    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"AI 服务请求失败: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"报告生成失败: {str(e)}")
