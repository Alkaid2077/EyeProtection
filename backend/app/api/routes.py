import base64
import binascii
import hashlib
import logging
import os
import secrets
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from time import monotonic
from typing import Any, Literal

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, Response, UploadFile, status
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.api.deps import CurrentUser, Db
from app.core.config import get_settings
from app.core.timeutil import shanghai_now, shanghai_today
from app.models import (
    ExerciseLog,
    ExercisePlan,
    EyeCareLog,
    FamilyBinding,
    OutdoorLog,
    OutdoorPlan,
    Profile,
    VisionRecord,
)
from app.repositories.outdoor import daily_total, family_visible_profile, owned_profile
from app.schemas.api import (
    AuthResponse,
    DailyMetrics,
    DailyReport,
    DevAuthRequest,
    ExerciseContentRead,
    ExerciseLogCreate,
    ExerciseLogRead,
    ExercisePlanCreate,
    ExercisePlanRead,
    ExercisePlanUpdate,
    EyeCareLogCreate,
    EyeCareLogRead,
    FamilyBindCodeRead,
    FamilyBindCodeRequest,
    FamilyBindRequest,
    FamilyMemberRead,
    KnowledgeCardRead,
    MeRead,
    MeUpdate,
    MonthlyLeaderboard,
    OutdoorLogCreate,
    OutdoorLogRead,
    OutdoorLogUpdate,
    OutdoorPlanCreate,
    OutdoorPlanRead,
    OutdoorPlanUpdate,
    PeriodMetrics,
    PeriodReport,
    ProfileCreate,
    ProfileRead,
    ProfileUpdate,
    RecommendationSlotRead,
    VisionRecordBase,
    VisionRecordCreate,
    VisionRecordRead,
    VisionRecordUpdate,
    VisionTrend,
    WeatherHourRead,
    WeatherRecommendation,
    WeatherRecommendationRequest,
    WechatAuthRequest,
)
from app.schemas.voice import (
    AIQuotaRead,
    AudioBase64Response,
    OutdoorParseResult,
    VoiceAudioBase64Request,
    VoiceParseResponse,
    VoiceTextRequest,
)
from app.services.ai_providers import ProviderError, get_asr_provider, get_llm_provider, get_tts_provider, synthesize_with_fallback

try:
    import importlib
    edge_tts = importlib.import_module("edge_tts")
except ImportError:
    edge_tts = None
from app.services.auth import WechatAuthError, auth_service
from app.services.exercise_content import get_exercise_content, is_exercise_content_ready
from app.services.knowledge_content import get_knowledge_cards
from app.services.leaderboard import build_monthly_leaderboard
from app.services.metrics import calculate_daily_metrics, calculate_period_metrics
from app.services.quota import consume, ensure_available, quota
from app.services.recommendation import find_suitable_slots
from app.services.reports import build_daily_report, build_period_report
from app.services.vision import build_vision_trend, list_vision_records
from app.services.voice_parser import has_explicit_duration, parse_outdoor_text
from app.services.weather import get_weather_provider

router = APIRouter()
_voice_last_request: dict[int, float] = {}
logger = logging.getLogger(__name__)


@router.get("/knowledge-cards", response_model=list[KnowledgeCardRead])
def knowledge_cards(_user: CurrentUser) -> list[KnowledgeCardRead]:
    return [
        KnowledgeCardRead(
            card_id=item.card_id,
            title=item.title,
            duration_seconds=item.duration_seconds,
            summary=item.summary,
            audio_url=item.audio_url,
            audio_status="available" if item.audio_url else "unavailable",
            content_version=item.content_version,
            ready=item.ready,
        )
        for item in get_knowledge_cards()
    ]


async def _synthesize_report_audio(
    period_type: Literal["weekly", "monthly"],
    user,
    db,
    profile_id: int,
    target_date: date | None,
) -> tuple[bytes, str]:
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    effective_date = target_date or shanghai_today()
    # Report audio is synthesized fresh on every request: the spoken text
    # depends on the profile goal and the latest outdoor logs, so any cached
    # MP3 would go stale the moment those change. Edge TTS is free and fast
    # enough for this small household-scale app.
    report = await build_period_report(
        db,
        profile,
        "week" if period_type == "weekly" else "month",
        effective_date,
    )
    try:
        audio, media_type = await synthesize_with_fallback(report.interpretation)
    except ProviderError as exc:
        logger.error(
            "tts_unavailable",
            extra={
                "event": "tts_unavailable",
                "profile_id": profile_id,
                "period_type": period_type,
                "date": effective_date.isoformat(),
                "detail": str(exc),
            },
        )
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("tts_unexpected_failure")
        raise HTTPException(status_code=503, detail="报告语音服务暂不可用") from exc
    return audio, media_type


@router.get("/reports/{period_type}/audio")
async def report_audio(
    period_type: Literal["weekly", "monthly"],
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
) -> Response:
    audio, media_type = await _synthesize_report_audio(period_type, user, db, profile_id, target_date)
    return Response(content=audio, media_type=media_type, headers={"Cache-Control": "private, no-store"})


@router.get("/reports/{period_type}/audio-base64", response_model=AudioBase64Response)
async def report_audio_base64(
    period_type: Literal["weekly", "monthly"],
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
) -> AudioBase64Response:
    """Return TTS as JSON for ``wx.cloud.callContainer`` clients.

    The original binary endpoint remains available for browsers and regular
    HTTP clients.  A mini-program can decode ``audio_base64`` and write it to
    a temporary file without calling ``wx.downloadFile``.
    """

    audio, media_type = await _synthesize_report_audio(period_type, user, db, profile_id, target_date)
    return AudioBase64Response(audio_base64=base64.b64encode(audio).decode("ascii"), content_type=media_type)


@router.get("/debug/tts-test")
async def tts_test(user: CurrentUser):
    """Diagnose TTS connectivity inside the cloud container.

    Returns which providers succeed or fail so you can identify the root cause
    without digging through container logs.
    """
    settings = get_settings()
    results: dict[str, Any] = {
        "configured_provider": settings.tts_provider,
        "tts_voice": settings.tts_voice,
        "tts_model": settings.tts_model or None,
        "tts_timeout_seconds": settings.tts_timeout_seconds,
        "tts_max_retries": settings.tts_max_retries,
        "has_ai_api_key": bool(settings.ai_api_key),
        "edge_tts_installed": edge_tts is not None,
        "providers": {},
    }
    test_text = "测试语音"
    for name in ("edge_tts", "openai_compatible", "fake"):
        entry: dict[str, Any] = {"status": "skipped"}
        try:
            provider = get_tts_provider(name)
            started = monotonic()
            audio, media_type = await provider.synthesize(test_text)
            elapsed_ms = round((monotonic() - started) * 1000)
            entry = {"status": "ok", "audio_bytes": len(audio), "media_type": media_type, "elapsed_ms": elapsed_ms}
        except ProviderError as exc:
            entry = {"status": "provider_error", "detail": str(exc)}
        except Exception as exc:
            entry = {"status": "error", "error_type": type(exc).__name__, "detail": str(exc)}
        results["providers"][name] = entry
    return results


@router.get("/leaderboards/monthly", response_model=MonthlyLeaderboard)
def monthly_leaderboard(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    board_type: Literal["friend", "national"] = Query(default="friend"),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    try:
        return build_monthly_leaderboard(db, profile, board_type, target_date or shanghai_today())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/auth/dev", response_model=AuthResponse)
def dev_auth(payload: DevAuthRequest, db: Db) -> AuthResponse:
    settings = get_settings()
    if settings.app_env != "development" or not settings.dev_auth_enabled:
        raise HTTPException(status_code=404, detail="开发身份未启用")
    _, token = auth_service.authenticate_dev(db, payload.dev_subject)
    return AuthResponse(access_token=token)


@router.post("/auth/wechat", response_model=AuthResponse)
async def wechat_auth(
    payload: WechatAuthRequest,
    db: Db,
    x_wx_openid: str | None = Header(default=None, alias="X-WX-OPENID"),
    x_wx_appid: str | None = Header(default=None, alias="X-WX-APPID"),
    x_wx_env: str | None = Header(default=None, alias="X-WX-ENV"),
) -> AuthResponse:
    """Authenticate CloudBase identity, falling back to a regular code exchange."""
    try:
        if x_wx_openid is not None:
            _, token = auth_service.authenticate_cloudbase(
                db,
                x_wx_openid,
                x_wx_appid or "",
                x_wx_env or "",
            )
        else:
            _, token = await auth_service.authenticate_wechat(db, payload.code)
    except WechatAuthError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return AuthResponse(access_token=token)


@router.get("/me", response_model=MeRead)
def get_me(user: CurrentUser) -> MeRead:
    return MeRead(
        id=user.id,
        nickname=user.nickname or "",
        avatar_url=user.avatar_url,
        has_wechat=bool(user.wechat_openid),
    )


@router.patch("/me", response_model=MeRead)
def update_me(payload: MeUpdate, user: CurrentUser, db: Db) -> MeRead:
    if payload.nickname is not None:
        user.nickname = payload.nickname.strip()[:50]
    if payload.avatar_url is not None:
        avatar = payload.avatar_url.strip()
        if avatar and not avatar.startswith("data:image/"):
            raise HTTPException(status_code=422, detail="头像格式不正确")
        user.avatar_url = avatar or None
    db.commit()
    db.refresh(user)
    return MeRead(
        id=user.id,
        nickname=user.nickname or "",
        avatar_url=user.avatar_url,
        has_wechat=bool(user.wechat_openid),
    )


@router.get("/profiles", response_model=list[ProfileRead])
def list_profiles(user: CurrentUser, db: Db):
    return db.scalars(select(Profile).where(Profile.user_id == user.id).order_by(Profile.id)).all()


@router.post("/profiles", response_model=ProfileRead, status_code=status.HTTP_201_CREATED)
def create_profile(payload: ProfileCreate, user: CurrentUser, db: Db):
    values = payload.model_dump()
    if values["birth_date"] is not None:
        values["birth_year"] = values["birth_date"].year
    profile = Profile(user_id=user.id, **values)
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return profile


@router.patch("/profiles/{profile_id}", response_model=ProfileRead)
def update_profile(profile_id: int, payload: ProfileUpdate, user: CurrentUser, db: Db):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    updates = payload.model_dump(exclude_unset=True)
    if "birth_date" in updates:
        updates["birth_year"] = updates["birth_date"].year
    enabled = updates.get("leaderboard_enabled", profile.leaderboard_enabled)
    display_nickname = updates.get("leaderboard_display_nickname", profile.leaderboard_display_nickname)
    if enabled and not display_nickname:
        raise HTTPException(status_code=422, detail="开启全国榜前请设置公开昵称")
    for field, value in updates.items():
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
    # Fixed-slot auto-fill may retry after a lost response; an identical
    # auto_plan row (same profile/date/start/end) must not be duplicated.
    if payload.source == "auto_plan" and payload.start_time and payload.end_time:
        existing = db.scalar(
            select(OutdoorLog).where(
                OutdoorLog.profile_id == payload.profile_id,
                OutdoorLog.date == payload.date,
                OutdoorLog.start_time == payload.start_time,
                OutdoorLog.end_time == payload.end_time,
                OutdoorLog.source == "auto_plan",
            )
        )
        if existing is not None:
            return existing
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


@router.patch("/outdoor-logs/{log_id}", response_model=OutdoorLogRead)
def update_outdoor_log(log_id: int, payload: OutdoorLogUpdate, user: CurrentUser, db: Db):
    log = db.scalar(
        select(OutdoorLog).join(Profile).where(OutdoorLog.id == log_id, Profile.user_id == user.id)
    )
    if log is None:
        raise HTTPException(status_code=404, detail="户外记录不存在")
    update_data = payload.model_dump(exclude_unset=True)
    # Partial PATCH must be validated against the stored row: a request that
    # only changes duration (or only one endpoint) can otherwise leave the
    # stored time pair and duration inconsistent with the POST rules.
    merged_start = update_data.get("start_time", log.start_time)
    merged_end = update_data.get("end_time", log.end_time)
    merged_duration = update_data.get("duration_minutes", log.duration_minutes)
    if (merged_start is None) != (merged_end is None):
        raise HTTPException(status_code=422, detail="开始时间和结束时间需同时填写或同时留空")
    if merged_start and merged_end:
        if merged_end <= merged_start:
            raise HTTPException(status_code=422, detail="结束时间必须晚于开始时间")
        start_minutes = merged_start.hour * 60 + merged_start.minute
        end_minutes = merged_end.hour * 60 + merged_end.minute
        if merged_duration and end_minutes - start_minutes != merged_duration:
            raise HTTPException(status_code=422, detail="时长必须与开始和结束时间一致")
    for key, value in update_data.items():
        setattr(log, key, value)
    db.commit()
    db.refresh(log)
    return log


@router.delete("/outdoor-logs/{log_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_outdoor_log(log_id: int, user: CurrentUser, db: Db):
    log = db.scalar(
        select(OutdoorLog).join(Profile).where(OutdoorLog.id == log_id, Profile.user_id == user.id)
    )
    if log is None:
        raise HTTPException(status_code=404, detail="户外记录不存在")
    db.delete(log)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/vision-records", response_model=VisionRecordRead, status_code=status.HTTP_201_CREATED)
def create_vision_record(payload: VisionRecordCreate, user: CurrentUser, db: Db):
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    record = VisionRecord(**payload.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@router.get("/vision-records", response_model=list[VisionRecordRead])
def get_vision_records(user: CurrentUser, db: Db, profile_id: int = Query()):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return list_vision_records(db, profile)


@router.get("/vision-trend", response_model=VisionTrend)
def get_vision_trend(user: CurrentUser, db: Db, profile_id: int = Query()):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return build_vision_trend(db, profile)


@router.patch("/vision-records/{record_id}", response_model=VisionRecordRead)
def update_vision_record(record_id: int, payload: VisionRecordUpdate, user: CurrentUser, db: Db):
    record = db.scalar(
        select(VisionRecord).join(Profile).where(VisionRecord.id == record_id, Profile.user_id == user.id)
    )
    if record is None:
        raise HTTPException(status_code=404, detail="视力记录不存在")
    values = {field: getattr(record, field) for field in VisionRecordBase.model_fields}
    values.update(payload.model_dump(exclude_unset=True))
    try:
        validated = VisionRecordBase.model_validate(values)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc
    for field, value in validated.model_dump().items():
        setattr(record, field, value)
    db.commit()
    db.refresh(record)
    return record


@router.delete("/vision-records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_vision_record(record_id: int, user: CurrentUser, db: Db) -> Response:
    record = db.scalar(
        select(VisionRecord).join(Profile).where(VisionRecord.id == record_id, Profile.user_id == user.id)
    )
    if record is None:
        raise HTTPException(status_code=404, detail="视力记录不存在")
    db.delete(record)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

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



@router.get("/metrics/weekly", response_model=PeriodMetrics)
def weekly_metrics(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return calculate_period_metrics(db, profile, "week", target_date or shanghai_today())


@router.get("/metrics/monthly", response_model=PeriodMetrics)
def monthly_metrics(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return calculate_period_metrics(db, profile, "month", target_date or shanghai_today())


@router.get("/reports/daily", response_model=DailyReport)
def daily_report(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return build_daily_report(db, profile, target_date or shanghai_today())


@router.get("/reports/weekly", response_model=PeriodReport)
async def weekly_report(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return await build_period_report(db, profile, "week", target_date or shanghai_today())


@router.get("/reports/monthly", response_model=PeriodReport)
async def monthly_report(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return await build_period_report(db, profile, "month", target_date or shanghai_today())

@router.get("/weather/recommendation", response_model=WeatherRecommendation)
async def weather_recommendation(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    latitude: float | None = Query(default=None, ge=-90, le=90),
    longitude: float | None = Query(default=None, ge=-180, le=180),
    current_time: datetime | None = Query(default=None),
):
    if (latitude is None) != (longitude is None):
        raise HTTPException(status_code=422, detail="经纬度必须同时提供")
    return await _build_weather_recommendation(
        user, db, profile_id, latitude, longitude, current_time
    )


@router.post("/weather/recommendation", response_model=WeatherRecommendation)
async def weather_recommendation_private(
    payload: WeatherRecommendationRequest,
    user: CurrentUser,
    db: Db,
):
    """Use a request body so coarse coordinates do not appear in access-log URLs."""
    return await _build_weather_recommendation(
        user,
        db,
        payload.profile_id,
        payload.latitude,
        payload.longitude,
        payload.current_time,
    )


async def _build_weather_recommendation(
    user,
    db,
    profile_id: int,
    latitude: float | None,
    longitude: float | None,
    current_time: datetime | None,
):
    profile = owned_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    now = current_time or shanghai_now()
    metrics = calculate_daily_metrics(db, profile, now.date())
    checkin_earned = metrics.outdoor_minutes >= 30
    location_available = latitude is not None and longitude is not None
    response = WeatherRecommendation(
        profile_id=profile.id, date=now.date(), current_time=now,
        outdoor_minutes=metrics.outdoor_minutes, daily_goal_minutes=metrics.daily_goal_minutes,
        remaining_minutes=metrics.remaining_minutes, checkin_earned=checkin_earned,
        location_available=location_available, weather_available=False, location_label=None, message="",
    )
    if location_available:
        assert latitude is not None and longitude is not None
        # Keep location transient and coarse (about 100 m), while avoiding
        # district misclassification that can happen with one decimal place.
        coarse_location = {"latitude": round(latitude, 3), "longitude": round(longitude, 3)}
    else:
        coarse_location = None
    provider = get_weather_provider(get_settings().weather_provider)
    if coarse_location is not None:
        try:
            response.location_label = await provider.get_location_label(coarse_location)
        except Exception:
            # The city label is display-only; reverse-geocoding failures must
            # not make weather recommendations unavailable.
            response.location_label = None
    try:
        weather = await provider.get_hourly_weather(coarse_location, start=now)
    except Exception:
        response.message = (
            "今日户外目标已完成。天气建议暂时不可用，户外记录仍可正常使用。"
            if metrics.remaining_minutes <= 0
            else "天气建议暂时不可用，户外记录仍可正常使用。"
        )
        return response
    if not weather:
        response.message = "天气建议暂时不可用，户外记录仍可正常使用。"
        return response
    try:
        daily_range = await provider.get_daily_temperature_range(coarse_location, target_date=now.date())
    except Exception:
        daily_range = None
    if daily_range is not None:
        response.daily_low_temperature_c, response.daily_high_temperature_c = daily_range
    candidates = [] if metrics.remaining_minutes <= 0 else find_suitable_slots(weather, current_time=now, remaining_minutes=metrics.remaining_minutes)
    response.weather_available = True
    current = next((item for item in weather if item.time >= now.replace(minute=0, second=0, microsecond=0)), None)
    response.current_weather = WeatherHourRead.model_validate(current.__dict__) if current else None
    response.recommended_slots = [
        RecommendationSlotRead.model_validate({
            "start": item.start,
            "end": item.end,
            "duration_minutes": item.duration_minutes,
            "weather": WeatherHourRead.model_validate(item.weather.__dict__),
        })
        for item in candidates
    ]
    if metrics.remaining_minutes <= 0:
        response.message = "今日户外目标已完成，天气仍为你保留。"
    elif candidates:
        first = candidates[0]
        location_hint = "，已按当前位置参考" if location_available else "（未开启定位，先按通用天气参考）"
        response.message = f"今天还差 {metrics.remaining_minutes} 分钟，{first.start:%H:%M} 后天气较适合，可以安排约 {first.duration_minutes} 分钟户外活动{location_hint}。"
    else:
        response.message = "今天暂时没有合适的天气时段，可以晚些再看看。"
    return response


async def _voice_response_async(db, user_id: int, profile_id: int, text: str) -> VoiceParseResponse:
    if owned_profile(db, profile_id, user_id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    settings = get_settings()
    transcript_fingerprint = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    # Keep voice diagnostics structured and privacy-safe: transcript text,
    # location and activity are intentionally never emitted to logs.
    logger.info(
        "voice_parse_started",
        extra={
            "event": "voice_parse_started",
            "user_id": user_id,
            "profile_id": profile_id,
            "transcript_length": len(text),
            "transcript_fingerprint": transcript_fingerprint,
            "input_channel": "text",
        },
    )
    if len(text) > settings.voice_max_text_length:
        raise HTTPException(status_code=413, detail="语音内容过长，请控制在 1000 字以内")
    try:
        ensure_available(db, user_id)
    except ValueError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    result = parse_outdoor_text(text).model_copy(update={"location": None, "activity": None})
    logger.info(
        "voice_rule_parser_completed",
        extra={
            "event": "voice_rule_parser_completed",
            "user_id": user_id,
            "profile_id": profile_id,
            "transcript_length": len(text),
            "transcript_fingerprint": transcript_fingerprint,
            "parser_status": "clarification" if result.needs_clarification else result.intent,
            "intent": result.intent,
            "duration_minutes": result.duration_minutes,
            "clarification_reason": result.clarification_question,
        },
    )
    # The LLM boundary is intentionally provider-based. Fake/dev mode returns only
    # a strict unsupported object; real credentials can be configured server-side.
    # Explicit but invalid/contradictory duration claims are handled by the
    # deterministic parser; an LLM must not pick one candidate or repair it by
    # guessing. Keep LLM fallback for missing context and unrelated input.
    if (result.intent == "unsupported" or result.needs_clarification) and settings.llm_provider != "fake" and not (
        result.needs_clarification and has_explicit_duration(text)
    ):
        logger.info(
            "voice_llm_fallback_started",
            extra={
                "event": "voice_llm_fallback_started",
                "user_id": user_id,
                "profile_id": profile_id,
                "transcript_length": len(text),
                "transcript_fingerprint": transcript_fingerprint,
                "provider": settings.llm_provider,
            },
        )
        try:
            raw = await get_llm_provider(settings.llm_provider).parse_outdoor_log(text, {"today": str(shanghai_today())})
            result = OutdoorParseResult.model_validate(raw).model_copy(update={"location": None, "activity": None})
        except Exception as exc:
            logger.warning(
                "voice_llm_fallback_failed",
                extra={
                    "event": "voice_llm_fallback_failed",
                    "user_id": user_id,
                    "profile_id": profile_id,
                    "transcript_length": len(text),
                    "transcript_fingerprint": transcript_fingerprint,
                    "provider": settings.llm_provider,
                    "error_type": type(exc).__name__,
                },
            )
            raise HTTPException(status_code=502, detail="智能解析服务暂不可用，请稍后再试") from exc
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
    logger.info(
        "voice_parse_completed",
        extra={
            "event": "voice_parse_completed",
            "user_id": user_id,
            "profile_id": profile_id,
            "transcript_length": len(text),
            "transcript_fingerprint": transcript_fingerprint,
            "status": status_name,
            "intent": result.intent,
            "duration_minutes": result.duration_minutes,
            "clarification_reason": result.clarification_question,
            "remaining_quota": max(limit - used, 0),
        },
    )
    return VoiceParseResponse(status=status_name, transcript=text, result=result, remaining_quota=max(limit - used, 0))


@router.get("/ai/quota", response_model=AIQuotaRead)
def ai_quota(user: CurrentUser, db: Db):
    used, limit = quota(db, user.id)
    return AIQuotaRead(used=used, limit=limit, remaining=max(limit - used, 0), date=shanghai_today())


@router.post("/ai/voice/parse-text", response_model=VoiceParseResponse)
async def parse_voice_text(payload: VoiceTextRequest, user: CurrentUser, db: Db):
    return await _voice_response_async(db, user.id, payload.profile_id, payload.text)


async def _parse_voice_audio_bytes(
    db,
    user_id: int,
    profile_id: int,
    duration_seconds: int,
    data: bytes,
    content_type: str | None,
    filename: str | None,
) -> VoiceParseResponse:
    """Run the same ASR pipeline for multipart and JSON/base64 audio."""

    settings = get_settings()
    if owned_profile(db, profile_id, user_id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    try:
        ensure_available(db, user_id)
    except ValueError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    if duration_seconds > settings.voice_max_duration_seconds:
        raise HTTPException(status_code=413, detail=f"录音最长 {settings.voice_max_duration_seconds} 秒，请重新录制")
    if content_type and not content_type.startswith("audio/"):
        raise HTTPException(status_code=415, detail="请上传音频文件")
    if len(data) > settings.voice_max_audio_bytes:
        raise HTTPException(status_code=413, detail="录音文件过大，请重新录制")
    now = monotonic()
    previous = _voice_last_request.get(user_id)
    if previous is not None and now - previous < settings.voice_rate_limit_seconds:
        raise HTTPException(status_code=429, detail="操作太频繁，请稍后再试")
    _voice_last_request[user_id] = now
    for stale_user, requested_at in list(_voice_last_request.items()):
        if now - requested_at > 60:
            _voice_last_request.pop(stale_user, None)

    suffix = Path(filename or "").suffix[:10] or ".audio"
    trace_id = uuid.uuid4().hex[:16]
    logger.info(
        "voice_audio_received",
        extra={
            "event": "voice_audio_received",
            "trace_id": trace_id,
            "user_id": user_id,
            "profile_id": profile_id,
            "bytes": len(data),
            "suffix": suffix,
            "content_type": content_type,
        },
    )
    temp = NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        temp.write(data)
        temp.close()
        asr_started = monotonic()
        try:
            text = await get_asr_provider(settings.asr_provider).transcribe(temp.name)
            logger.info(
                "voice_asr_completed",
                extra={
                    "event": "voice_asr_completed",
                    "user_id": user_id,
                    "profile_id": profile_id,
                    "trace_id": trace_id,
                    "transcript_length": len(text),
                    "provider": settings.asr_provider,
                    "input_channel": "audio",
                    "elapsed_ms": round((monotonic() - asr_started) * 1000),
                    "upstream_status": 200,
                    "error_code": None,
                },
            )
        except ProviderError as exc:
            logger.warning(
                "voice_asr_failed",
                extra={
                    "event": "voice_asr_failed",
                    "user_id": user_id,
                    "profile_id": profile_id,
                    "trace_id": getattr(exc, "trace_id", None) or trace_id,
                    "provider": settings.asr_provider,
                    "error_type": type(exc).__name__,
                    "elapsed_ms": round((monotonic() - asr_started) * 1000),
                    "upstream_status": getattr(exc, "upstream_status", None),
                    "error_code": getattr(exc, "error_code", None),
                },
            )
            raise HTTPException(status_code=502, detail=str(exc)) from exc
    finally:
        try:
            os.unlink(temp.name)
        except OSError:
            pass
        data = b""
    return await _voice_response_async(db, user_id, profile_id, text)


@router.post("/ai/voice/parse", response_model=VoiceParseResponse)
async def parse_voice_audio(
    user: CurrentUser,
    db: Db,
    profile_id: int = Form(...),
    duration_seconds: int = Form(..., ge=1, le=120),
    audio: UploadFile = File(...),
):
    settings = get_settings()
    data = await audio.read(settings.voice_max_audio_bytes + 1)
    await audio.close()
    return await _parse_voice_audio_bytes(
        db, user.id, profile_id, duration_seconds, data, audio.content_type, audio.filename
    )


def _decode_audio_base64(value: str) -> tuple[bytes, str | None]:
    """Decode regular base64 or a ``data:audio/...;base64,...`` value."""

    encoded = value.strip()
    data_url_type: str | None = None
    if encoded.lower().startswith("data:"):
        header, separator, encoded = encoded.partition(",")
        if not separator or ";base64" not in header.lower():
            raise HTTPException(status_code=422, detail="音频必须是 base64 编码")
        data_url_type = header[5:].split(";", 1)[0].strip() or None
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="音频 base64 编码无效") from exc
    if not data:
        raise HTTPException(status_code=422, detail="音频内容不能为空")
    return data, data_url_type


@router.post("/ai/voice/parse-base64", response_model=VoiceParseResponse)
async def parse_voice_audio_base64(payload: VoiceAudioBase64Request, user: CurrentUser, db: Db):
    """JSON/base64 equivalent of ``/ai/voice/parse`` for callContainer."""

    data, data_url_type = _decode_audio_base64(payload.audio_base64)
    return await _parse_voice_audio_bytes(
        db,
        user.id,
        payload.profile_id,
        payload.duration_seconds,
        data,
        data_url_type or payload.content_type,
        payload.filename,
    )

@router.get("/exercise-content", response_model=list[ExerciseContentRead])
def exercise_content() -> list[ExerciseContentRead]:
    return [
        ExerciseContentRead(
            content_version=item.content_version,
            section_id=item.section_id,
            title=item.title,
            illustration_url=item.illustration_url,
            instruction=item.instruction,
            safety_note=item.safety_note,
            audio_url=item.audio_url,
            audio_status="available" if item.audio_url else "unavailable",
            ready=item.ready,
            duration_seconds=item.duration_seconds,
        )
        for item in get_exercise_content()
    ]


@router.get("/exercise-plans", response_model=list[ExercisePlanRead])
def list_exercise_plans(user: CurrentUser, db: Db, profile_id: int = Query()):
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return db.scalars(
        select(ExercisePlan).where(ExercisePlan.profile_id == profile_id).order_by(ExercisePlan.weekday, ExercisePlan.planned_time, ExercisePlan.id)
    ).all()


@router.post("/exercise-plans", response_model=ExercisePlanRead, status_code=status.HTTP_201_CREATED)
def create_exercise_plan(payload: ExercisePlanCreate, user: CurrentUser, db: Db):
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    plan = ExercisePlan(**payload.model_dump())
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return plan


@router.patch("/exercise-plans/{plan_id}", response_model=ExercisePlanRead)
def update_exercise_plan(plan_id: int, payload: ExercisePlanUpdate, user: CurrentUser, db: Db):
    plan = db.scalar(select(ExercisePlan).join(Profile).where(ExercisePlan.id == plan_id, Profile.user_id == user.id))
    if plan is None:
        raise HTTPException(status_code=404, detail="眼保健操计划不存在")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(plan, field, value)
    db.commit()
    db.refresh(plan)
    return plan


@router.delete("/exercise-plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exercise_plan(plan_id: int, user: CurrentUser, db: Db) -> Response:
    plan = db.scalar(select(ExercisePlan).join(Profile).where(ExercisePlan.id == plan_id, Profile.user_id == user.id))
    if plan is None:
        raise HTTPException(status_code=404, detail="眼保健操计划不存在")
    db.delete(plan)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/exercise-logs", response_model=list[ExerciseLogRead])
def list_exercise_logs(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    query = select(ExerciseLog).where(ExerciseLog.profile_id == profile_id)
    if target_date:
        query = query.where(ExerciseLog.date == target_date)
    return db.scalars(query.order_by(ExerciseLog.date.desc(), ExerciseLog.completed_at.desc(), ExerciseLog.id.desc())).all()


@router.post("/exercise-logs", response_model=ExerciseLogRead, status_code=status.HTTP_201_CREATED)
def complete_exercise(payload: ExerciseLogCreate, user: CurrentUser, db: Db):
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    if not payload.completed:
        raise HTTPException(status_code=422, detail="只有完成整套跟练后才能记录")
    content = get_exercise_content()
    if not is_exercise_content_ready(content, payload.content_version):
        raise HTTPException(status_code=409, detail="固定审核内容尚未配置，暂不能记录完成")
    log = ExerciseLog(
        profile_id=payload.profile_id,
        date=payload.date,
        planned_time=payload.planned_time,
        completed_at=datetime.now(),
        content_version=payload.content_version,
    )
    db.add(log)
    db.commit()
    db.refresh(log)
    return log


# ---------- 家庭绑定：家长只读查看孩子档案 ----------


def _generate_bind_code(db: Db) -> str:
    for _ in range(10):
        code = f"{secrets.randbelow(1_000_000):06d}"
        if db.scalar(select(FamilyBinding).where(FamilyBinding.bind_code == code)) is None:
            return code
    raise HTTPException(status_code=503, detail="绑定码生成失败，请稍后再试")


# 绑定码只有 10 分钟有效；兑换接口再做一个轻量的进程内尝试限流，
# 防止单个微信用户短时间反复试 6 位码。真正兑换仍由数据库条件更新保证一次性。
FAMILY_BIND_TTL = timedelta(minutes=10)
FAMILY_BIND_ATTEMPT_WINDOW_SECONDS = 60
FAMILY_BIND_MAX_ATTEMPTS = 5
_family_bind_attempts: dict[tuple[int, str], list[float]] = {}
_family_bind_attempts_lock = Lock()


def _family_bind_attempt_key(user: Any) -> tuple[int, str]:
    # dev_subject 避免测试/开发数据库重建后用户 id 复用；正式微信用户回退到 id。
    return (int(user.id), str(getattr(user, "dev_subject", None) or "wechat"))


def _allow_family_bind_attempt(user: Any) -> bool:
    now = monotonic()
    key = _family_bind_attempt_key(user)
    with _family_bind_attempts_lock:
        recent = [stamp for stamp in _family_bind_attempts.get(key, []) if now - stamp < FAMILY_BIND_ATTEMPT_WINDOW_SECONDS]
        if len(recent) >= FAMILY_BIND_MAX_ATTEMPTS:
            _family_bind_attempts[key] = recent
            return False
        recent.append(now)
        _family_bind_attempts[key] = recent
        return True


def _clear_family_bind_attempts(user: Any) -> None:
    with _family_bind_attempts_lock:
        _family_bind_attempts.pop(_family_bind_attempt_key(user), None)


@router.post("/family/bind-code", response_model=FamilyBindCodeRead)
def create_family_bind_code(payload: FamilyBindCodeRequest, user: CurrentUser, db: Db):
    """档案属主生成/刷新 6 位绑定码，10 分钟内有效，每次调用都换新码。"""
    profile = owned_profile(db, payload.profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    binding = db.scalar(select(FamilyBinding).where(FamilyBinding.profile_id == profile.id))
    if binding is None:
        binding = FamilyBinding(profile_id=profile.id, parent_user_id=None)
        db.add(binding)
    binding.bind_code = _generate_bind_code(db)
    binding.code_expires_at = datetime.now() + FAMILY_BIND_TTL
    db.commit()
    db.refresh(binding)
    return FamilyBindCodeRead(code=binding.bind_code, expires_at=binding.code_expires_at)


@router.post("/family/bind", response_model=ProfileRead)
def bind_family(payload: FamilyBindRequest, user: CurrentUser, db: Db):
    """当前登录用户作为家长，凭有效绑定码绑定孩子档案。"""
    if not _allow_family_bind_attempt(user):
        raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试或让孩子重新生成绑定码")
    now = datetime.now()
    code = payload.code.strip()
    binding = db.scalar(
        select(FamilyBinding).where(
            FamilyBinding.bind_code == code,
            FamilyBinding.parent_user_id.is_(None),
            FamilyBinding.code_expires_at > now,
        )
    )
    if binding is None:
        raise HTTPException(status_code=404, detail="绑定码无效或已过期，请让孩子重新生成")
    if binding.profile.user_id == user.id:
        raise HTTPException(status_code=422, detail="不能绑定自己的档案")
    # 条件 UPDATE 让并发兑换只有一个请求能成功；同时清掉 code，确保一次性兑换。
    result = db.execute(
        update(FamilyBinding)
        .where(
            FamilyBinding.id == binding.id,
            FamilyBinding.bind_code == code,
            FamilyBinding.parent_user_id.is_(None),
            FamilyBinding.code_expires_at > now,
        )
        .values(parent_user_id=user.id, bind_code=None, code_expires_at=None)
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=404, detail="绑定码无效或已被使用，请让孩子重新生成")
    db.commit()
    _clear_family_bind_attempts(user)
    db.refresh(binding)
    return binding.profile


@router.get("/family/members", response_model=list[FamilyMemberRead])
def list_family_members(user: CurrentUser, db: Db):
    """当前家长已绑定的孩子档案列表，附带今天户外分钟数。"""
    bindings = db.scalars(
        select(FamilyBinding).where(FamilyBinding.parent_user_id == user.id).order_by(FamilyBinding.id)
    ).all()
    today = shanghai_today()
    return [
        FamilyMemberRead(
            profile=ProfileRead.model_validate(binding.profile),
            today_minutes=daily_total(db, binding.profile_id, today),
        )
        for binding in bindings
    ]


@router.get("/family/profiles/{profile_id}/outdoor-logs", response_model=list[OutdoorLogRead])
def family_outdoor_logs(
    profile_id: int,
    user: CurrentUser,
    db: Db,
    target_date: date | None = Query(default=None, alias="date"),
):
    """已绑定家长只读查看孩子的户外记录。"""
    profile = family_visible_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    query = select(OutdoorLog).where(OutdoorLog.profile_id == profile_id)
    if target_date:
        query = query.where(OutdoorLog.date == target_date)
    logs = db.scalars(query.order_by(OutdoorLog.date.desc(), OutdoorLog.id.desc())).all()
    # 家长只读视图不需要也不应暴露孩子的精确地点；地点由孩子本人页面查看/编辑。
    safe_logs = []
    for log in logs:
        item = OutdoorLogRead.model_validate(log)
        item.location_text = None
        safe_logs.append(item)
    return safe_logs


@router.get("/family/profiles/{profile_id}/metrics/daily", response_model=DailyMetrics)
def family_daily_metrics(
    profile_id: int,
    user: CurrentUser,
    db: Db,
    target_date: date | None = Query(default=None, alias="date"),
):
    """已绑定家长只读查看孩子某天的户外达标情况。"""
    profile = family_visible_profile(db, profile_id, user.id)
    if profile is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return calculate_daily_metrics(db, profile, target_date or shanghai_today())


# ---------- 固定户外时段（工作日/周末分组，多时段） ----------


@router.get("/outdoor-plans", response_model=list[OutdoorPlanRead])
def list_outdoor_plans(user: CurrentUser, db: Db, profile_id: int = Query()):
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    return db.scalars(
        select(OutdoorPlan)
        .where(OutdoorPlan.profile_id == profile_id)
        .order_by(OutdoorPlan.weekday_group, OutdoorPlan.start_time, OutdoorPlan.id)
    ).all()


@router.post("/outdoor-plans", response_model=OutdoorPlanRead, status_code=status.HTTP_201_CREATED)
def create_outdoor_plan(payload: OutdoorPlanCreate, user: CurrentUser, db: Db):
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    plan = OutdoorPlan(**payload.model_dump())
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return plan


@router.patch("/outdoor-plans/{plan_id}", response_model=OutdoorPlanRead)
def update_outdoor_plan(plan_id: int, payload: OutdoorPlanUpdate, user: CurrentUser, db: Db):
    plan = db.scalar(
        select(OutdoorPlan).join(Profile).where(OutdoorPlan.id == plan_id, Profile.user_id == user.id)
    )
    if plan is None:
        raise HTTPException(status_code=404, detail="户外时段不存在")
    updates = payload.model_dump(exclude_unset=True)
    merged_start = updates.get("start_time", plan.start_time)
    merged_end = updates.get("end_time", plan.end_time)
    if merged_end <= merged_start:
        raise HTTPException(status_code=422, detail="结束时间必须晚于开始时间")
    for field, value in updates.items():
        setattr(plan, field, value)
    db.commit()
    db.refresh(plan)
    return plan


@router.delete("/outdoor-plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_outdoor_plan(plan_id: int, user: CurrentUser, db: Db) -> Response:
    plan = db.scalar(
        select(OutdoorPlan).join(Profile).where(OutdoorPlan.id == plan_id, Profile.user_id == user.id)
    )
    if plan is None:
        raise HTTPException(status_code=404, detail="户外时段不存在")
    db.delete(plan)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- 今日护眼轨迹（勾选式任务，后端只存取勾选状态） ----------


@router.get("/eye-care-logs", response_model=list[EyeCareLogRead])
def list_eye_care_logs(
    user: CurrentUser,
    db: Db,
    profile_id: int = Query(),
    target_date: date | None = Query(default=None, alias="date"),
):
    if owned_profile(db, profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    query = select(EyeCareLog).where(EyeCareLog.profile_id == profile_id)
    if target_date:
        query = query.where(EyeCareLog.date == target_date)
    return db.scalars(query.order_by(EyeCareLog.date.desc(), EyeCareLog.id.desc())).all()


@router.post("/eye-care-logs", response_model=EyeCareLogRead, status_code=status.HTTP_201_CREATED)
def create_eye_care_log(payload: EyeCareLogCreate, user: CurrentUser, db: Db):
    """幂等：同一档案同一天同一任务已勾选则直接返回原记录。"""
    if owned_profile(db, payload.profile_id, user.id) is None:
        raise HTTPException(status_code=404, detail="儿童档案不存在")
    existing = db.scalar(
        select(EyeCareLog).where(
            EyeCareLog.profile_id == payload.profile_id,
            EyeCareLog.date == payload.date,
            EyeCareLog.task_key == payload.task_key,
        )
    )
    if existing is not None:
        return existing
    log = EyeCareLog(
        profile_id=payload.profile_id,
        date=payload.date,
        task_key=payload.task_key,
        completed_at=datetime.now(),
    )
    db.add(log)
    try:
        db.commit()
    except IntegrityError:
        # Concurrent duplicate check-ins race past the pre-fetch; the unique
        # constraint wins, so fall back to the existing row instead of 500.
        db.rollback()
        existing = db.scalar(
            select(EyeCareLog).where(
                EyeCareLog.profile_id == payload.profile_id,
                EyeCareLog.date == payload.date,
                EyeCareLog.task_key == payload.task_key,
            )
        )
        if existing is not None:
            return existing
        raise
    db.refresh(log)
    return log


@router.delete("/eye-care-logs/{log_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_eye_care_log(log_id: int, user: CurrentUser, db: Db) -> Response:
    log = db.scalar(
        select(EyeCareLog).join(Profile).where(EyeCareLog.id == log_id, Profile.user_id == user.id)
    )
    if log is None:
        raise HTTPException(status_code=404, detail="护眼记录不存在")
    db.delete(log)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
