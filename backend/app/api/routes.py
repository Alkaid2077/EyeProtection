from datetime import date

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import select

from app.api.deps import CurrentUser, Db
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
from app.services.auth import auth_service
from app.services.metrics import calculate_daily_metrics

router = APIRouter()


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
    log = OutdoorLog(**payload.model_dump(), source="manual")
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
