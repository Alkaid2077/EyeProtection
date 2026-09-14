from datetime import date as Date
from datetime import time as Time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class OutdoorParseResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    valid: bool
    intent: Literal["outdoor_log", "unsupported"]
    date: Date | None = None
    start_time: Time | None = None
    end_time: Time | None = None
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)
    location: str | None = Field(default=None, max_length=100)
    activity: str | None = Field(default=None, max_length=100)
    needs_clarification: bool = False
    clarification_question: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def validate_result(self):
        if self.intent == "unsupported":
            fields = (self.date, self.start_time, self.end_time, self.duration_minutes, self.location, self.activity)
            if self.valid or self.needs_clarification or any(value is not None for value in fields):
                raise ValueError("unsupported 结果不能带业务字段")
            return self
        if not self.valid:
            raise ValueError("outdoor_log 必须 valid=true")
        if self.needs_clarification:
            if not self.clarification_question or self.duration_minutes is not None:
                raise ValueError("澄清结果必须提供问题且不能猜测时长")
        elif self.duration_minutes is None:
            raise ValueError("完整结果必须包含时长")
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("开始和结束时间需同时填写")
        if self.start_time and self.end_time:
            minutes = (self.end_time.hour * 60 + self.end_time.minute) - (self.start_time.hour * 60 + self.start_time.minute)
            if minutes <= 0 or self.duration_minutes != minutes:
                raise ValueError("起止时间与时长不一致或跨日")
        return self


class VoiceParseResponse(BaseModel):
    status: Literal["parsed", "clarification", "unsupported"]
    transcript: str | None = None
    result: OutdoorParseResult
    remaining_quota: int


class VoiceTextRequest(BaseModel):
    profile_id: int
    text: str = Field(min_length=1)


class AIQuotaRead(BaseModel):
    used: int
    limit: int
    remaining: int
    date: Date
