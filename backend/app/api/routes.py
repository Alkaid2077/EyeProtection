import os
from datetime import date
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import monotonic
from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select

from app.api.deps import CurrentUser, Db
from app.core.config import get_settings
from app.models import OutdoorLog, Profile
from app.repositories.outdoor import owned_profile
from app.schemas.api import (
    AuthResponse,
    DailyMetrics,
    DevAuthRequest,
    OutdoorLogCreate,
    OutdoorLogRead,
    ProfileCreate,
    ProfileRead,
    ProfileUpdate,
)
from app.schemas.voice import AIQuotaRead, OutdoorParseResult, VoiceParseResponse, VoiceTextRequest
from app.services.ai_providers import ProviderError, get_asr_provider, get_llm_provider
from app.services.auth import auth_service
from app.services.metrics import calculate_daily_metrics
from app.services.quota import consume, ensure_available, quota
from app.services.voice_parser import parse_outdoor_text

router = APIRouter()
_voice_last_request: dict[int, float] = {}


@router.post("/auth/dev", response_model=AuthResponse)
def dev_auth(payload: DevAuthRequest, db: Db) -> AuthResponse:
    _, token = auth_service.authenticate(db, payload.dev_subject)
    return AuthResponse(access_token=token)


@router.get("/profiles", response_model=list[ProfileRead])
def list_profiles(user: CurrentUser, db: Db):
    return db.scalars(select(Profile).where(Profile.user_id == user.id).order_by(Profile.id)).all()


@router.post("/profiles", response_model=ProfileRead, status_code=status.HTTP_201_CREATED)
def create_profile(payload: ProfileCreate, user: CurrentUser, db: Db):
    profile = Profile(user_id=user.id, **payload.model_dump())
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


@router.patch("/profiles/{profile_id}", response_model=ProfileRead)
def update_profile(profile_id: int, payload: ProfileUpdate, user: CurrentUser, db: Db):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(profile, field, value)
    db.commit()
    db.refresh(profile)
    return profile


@router.delete("/profiles/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_profile(profile_id: int, user: CurrentUser, db: Db) -> Response:
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    db.delete(profile)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/outdoor-logs", response_model=OutdoorLogRead, status_code=201)
def create_outdoor_log(payload: OutdoorLogCreate, user: CurrentUser, db: Db):
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    log = OutdoorLog(**payload.model_dump())
    db.add(log)
    db.commit()
    db.refresh(log)
    return log


@router.get("/outdoor-logs", response_model=list[OutdoorLogRead])
def list_outdoor_logs(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    query = select(OutdoorLog).where(OutdoorLog.profile_id == profile_id)
    if target_date:
        query = query.where(OutdoorLog.date == target_date)
    return db.scalars(query.order_by(OutdoorLog.date.desc(), OutdoorLog.id.desc())).all()


@router.get("/metrics/daily", response_model=DailyMetrics)
def daily_metrics(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date = Query(alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return calculate_daily_metrics(db, profile, target_date)


async def _voice_response_async(db, user_id: int, profile_id: int, text: str) -> VoiceParseResponse:
    if owned_profile(db, profile_id, user_id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    settings = get_settings()
    if len(text) > settings.voice_max_text_length:
        raise HTTPException(status_code=413, detail="语音内容过长，请控制在 1000 字以内")
    try:
        ensure_available(db, user_id)
    except ValueError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    result = parse_outdoor_text(text)
    # The LLM boundary is intentionally provider-based. Fake/dev mode returns only
    # a strict unsupported object; real credentials can be configured server-side.
    if (result.intent == "unsupported" or result.needs_clarification) and settings.llm_provider != "fake":
        try:
            raw = await get_llm_provider(settings.llm_provider).parse_outdoor_log(text, {"today": str(date.today())})
            result = OutdoorParseResult.model_validate(raw)
        except Exception as exc:
            raise HTTPException(status_code=502, detail="AI 解析服务暂不可用，请稍后再试") from exc
    if result.intent == "outdoor_log" and not result.needs_clarification:
        try:
            used, limit = consume(db, user_id)
        except ValueError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
    else:
        used, limit = quota(db, user_id)
    status_name: Literal["parsed", "clarification", "unsupported"] = (
        "unsupported" if result.intent == "unsupported" else ("clarification" if result.needs_clarification else "parsed")
    )
    return VoiceParseResponse(status=status_name, transcript=text, result=result, remaining_quota=max(limit - used, 0))


@router.get("/ai/quota", response_model=AIQuotaRead)
def ai_quota(user: CurrentUser, db: Db):
    used, limit = quota(db, user.id)
    return AIQuotaRead(used=used, limit=limit, remaining=max(limit - used, 0), date=date.today())


@router.post("/ai/voice/parse-text", response_model=VoiceParseResponse)
async def parse_voice_text(payload: VoiceTextRequest, user: CurrentUser, db: Db):
    return await _voice_response_async(db, user.id, payload.profile_id, payload.text)


@router.post("/ai/voice/parse", response_model=VoiceParseResponse)
async def parse_voice_audio(
    user: CurrentUser,
    db: Db,
    profile_id: int = Form(...),
    duration_seconds: int = Form(..., ge=1, le=120),
    audio: UploadFile = File(...),
):
    settings = get_settings()
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    try:
        ensure_available(db, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    if duration_seconds > settings.voice_max_duration_seconds:
        raise HTTPException(status_code=413, detail="录音最长 120 秒，请重新录制")
    if audio.content_type and not audio.content_type.startswith("audio/"):
        raise HTTPException(status_code=415, detail="请上传音频文件")
    data = await audio.read(settings.voice_max_audio_bytes + 1)
    await audio.close()
    if len(data) > settings.voice_max_audio_bytes:
        raise HTTPException(status_code=413, detail="录音文件过大，请重新录制")
    now = monotonic()
    previous = _voice_last_request.get(user.id)
    if previous is not None and now - previous < settings.voice_rate_limit_seconds:
        raise HTTPException(status_code=429, detail="操作太频繁，请稍后再试")
    _voice_last_request[user.id] = now
    for stale_user, requested_at in list(_voice_last_request.items()):
        if now - requested_at > 60:
            _voice_last_request.pop(stale_user, None)

    suffix = Path(audio.filename or "").suffix[:10] or ".audio"
    temp = NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        temp.write(data)
        temp.close()
        try:
            text = await get_asr_provider(settings.asr_provider).transcribe(temp.name)
        except ProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
    finally:
        try:
            os.unlink(temp.name)
        except OSError:
            pass
        data = b""
    return await _voice_response_async(db, user.id, profile_id, text)
