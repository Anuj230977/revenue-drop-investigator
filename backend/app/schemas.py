from pydantic import BaseModel, Field


class AnalyzeRequest(BaseModel):
    baseline_month: str | None = None
    current_month: str | None = None
    statuses: list[str] = Field(default_factory=lambda: ["delivered"])
    category: str = "all"
    state: str = "all"


class ExplainRequest(AnalyzeRequest):
    question: str = "Why did revenue change between the selected months?"
