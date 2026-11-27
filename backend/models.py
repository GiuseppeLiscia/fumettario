from datetime import date
from typing import Literal, Optional
from sqlalchemy import event
from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel

Currency = Literal["EUR", "ITL", "USD"]


class Publisher(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)


class Series(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    title: str = Field(index=True)
    publisher_id: Optional[int] = Field(default=None, foreign_key="publisher.id")
    start_year: Optional[int] = None
    notes: Optional[str] = None


class Issue(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    series_id: int = Field(foreign_key="series.id", index=True)
    number: str
    title: Optional[str] = None
    release_date: Optional[date] = None
    authors: Optional[str] = None
    barcode: Optional[str] = Field(default=None, index=True)
    cover_url: Optional[str] = None
    subtitle: Optional[str] = None
    plot: Optional[str] = None
    genres: Optional[str] = None  # separati da virgola
    pages: Optional[int] = None
    language: Optional[str] = None
    color: Optional[str] = None
    format: Optional[str] = None
    publisher: Optional[str] = None
    tpb: bool = False
    variant: Optional[str] = None
    pub_day: Optional[int] = None
    pub_month: Optional[int] = None
    pub_year: Optional[int] = None
    cover_price: Optional[float] = None
    back_cover_url: Optional[str] = None
    dimensions: Optional[str] = None
    cover_currency: str = "EUR"


class Copy(SQLModel, table=True):
    __tablename__ = "copies"

    id: Optional[int] = Field(default=None, primary_key=True)
    issue_id: int = Field(foreign_key="issue.id", index=True)
    status: str = "owned"  # "owned" oppure "wishlist"
    condition: Optional[str] = None
    purchase_price: Optional[float] = None
    purchase_date: Optional[date] = None
    estimated_value: Optional[float] = None
    notes: Optional[str] = None
    rating: Optional[int] = None
    storage_box: Optional[str] = None
    owner: Optional[str] = None
    is_read: bool = False
    times_read: int = 0
    read_date: Optional[date] = None
    purchase_currency: str = "EUR"
    estimated_currency: str = "EUR"


class SeriesCreate(SQLModel):
    title: str
    publisher_id: Optional[int] = None
    start_year: Optional[int] = None
    notes: Optional[str] = None


class SeriesUpdate(SQLModel):
    title: Optional[str] = None
    start_year: Optional[int] = None
    notes: Optional[str] = None


class IssueDetails(SQLModel):
    title: Optional[str] = None
    release_date: Optional[date] = None
    authors: Optional[str] = None
    barcode: Optional[str] = None
    subtitle: Optional[str] = None
    plot: Optional[str] = None
    genres: Optional[str] = None
    pages: Optional[int] = Field(default=None, ge=0, le=100000)
    language: Optional[str] = None
    color: Optional[str] = None
    format: Optional[str] = None
    publisher: Optional[str] = None
    tpb: bool = False
    variant: Optional[str] = None
    pub_day: Optional[int] = Field(default=None, ge=1, le=31)
    pub_month: Optional[int] = Field(default=None, ge=1, le=12)
    pub_year: Optional[int] = Field(default=None, ge=1800, le=2100)
    cover_price: Optional[float] = Field(default=None, ge=0)
    dimensions: Optional[str] = None
    cover_currency: Currency = "EUR"


class IssueCreate(IssueDetails):
    series_id: int
    number: str
    cover_url: Optional[str] = None


class IssueUpdate(IssueDetails):
    number: Optional[str] = None


class CopyCreate(SQLModel):
    issue_id: int
    status: Literal["owned", "wishlist"] = "owned"
    condition: Optional[str] = None
    purchase_price: Optional[float] = None
    purchase_date: Optional[date] = None
    estimated_value: Optional[float] = None
    notes: Optional[str] = None
    rating: Optional[int] = Field(default=None, ge=0, le=10)
    storage_box: Optional[str] = None
    owner: Optional[str] = None
    is_read: bool = False
    times_read: int = Field(default=0, ge=0, le=100000)
    read_date: Optional[date] = None
    purchase_currency: Currency = "EUR"
    estimated_currency: Currency = "EUR"


class CopyUpdate(SQLModel):
    status: Optional[Literal["owned", "wishlist"]] = None
    condition: Optional[str] = None
    purchase_price: Optional[float] = None
    purchase_date: Optional[date] = None
    estimated_value: Optional[float] = None
    notes: Optional[str] = None
    rating: Optional[int] = Field(default=None, ge=0, le=10)
    storage_box: Optional[str] = None
    owner: Optional[str] = None
    is_read: Optional[bool] = None
    times_read: Optional[int] = Field(default=None, ge=0, le=100000)
    read_date: Optional[date] = None
    purchase_currency: Optional[Currency] = None
    estimated_currency: Optional[Currency] = None


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True)
    password_hash: str


class AuthSession(SQLModel, table=True):
    __tablename__ = "sessions"

    token_hash: str = Field(primary_key=True)
    user_id: int = Field(foreign_key="users.id", index=True)
    expires_at: NaiveDatetime


class Credentials(SQLModel):
    username: str
    password: str


class ListValue(SQLModel, table=True):
    __tablename__ = "list_values"

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = Field(index=True)
    name: str


class ListItemCreate(SQLModel):
    name: str


class Creator(SQLModel, table=True):
    __tablename__ = "creators"

    id: Optional[int] = Field(default=None, primary_key=True)
    issue_id: int = Field(foreign_key="issue.id", index=True)
    role: str
    name: str = Field(index=True)
    sort_name: Optional[str] = None


class Character(SQLModel, table=True):
    __tablename__ = "characters"

    id: Optional[int] = Field(default=None, primary_key=True)
    issue_id: int = Field(foreign_key="issue.id", index=True)
    name: str = Field(index=True)
    sort_name: Optional[str] = None
    real_name: Optional[str] = None


class CreatorIn(SQLModel):
    role: str
    name: str
    sort_name: Optional[str] = None


class CharacterIn(SQLModel):
    name: str
    sort_name: Optional[str] = None
    real_name: Optional[str] = None


class CreditsIn(SQLModel):
    creators: list[CreatorIn] = Field(default_factory=list)
    characters: list[CharacterIn] = Field(default_factory=list)


class CoverUrlIn(SQLModel):
    url: str
    side: Literal["front", "back"] = "front"


class Story(SQLModel, table=True):
    __tablename__ = "stories"

    id: Optional[int] = Field(default=None, primary_key=True)
    issue_id: int = Field(foreign_key="issue.id", index=True)
    position: int = 0
    title: Optional[str] = None
    issue_number: Optional[str] = None
    start_page: int = 0
    pages: Optional[int] = None
    color: Optional[str] = None
    rating: Optional[int] = None
    plot: Optional[str] = None
    notes: Optional[str] = None
    image_url: Optional[str] = None
    updated_at: Optional[str] = None


class StoryCreator(SQLModel, table=True):
    __tablename__ = "story_creators"

    id: Optional[int] = Field(default=None, primary_key=True)
    story_id: int = Field(foreign_key="stories.id", index=True)
    role: str
    name: str
    sort_name: Optional[str] = None


class StoryCharacter(SQLModel, table=True):
    __tablename__ = "story_characters"

    id: Optional[int] = Field(default=None, primary_key=True)
    story_id: int = Field(foreign_key="stories.id", index=True)
    name: str
    sort_name: Optional[str] = None
    real_name: Optional[str] = None


class StoryIn(SQLModel):
    id: Optional[int] = None
    title: Optional[str] = None
    issue_number: Optional[str] = None
    start_page: int = Field(default=0, ge=0, le=100000)
    pages: Optional[int] = Field(default=None, ge=0, le=100000)
    color: Optional[str] = None
    rating: Optional[int] = Field(default=None, ge=0, le=10)
    plot: Optional[str] = None
    notes: Optional[str] = None
    creators: list[CreatorIn] = Field(default_factory=list)
    characters: list[CharacterIn] = Field(default_factory=list)


class StoriesIn(SQLModel):
    stories: list[StoryIn] = Field(default_factory=list)

class SavedFilter(SQLModel, table=True):
    __tablename__ = "saved_filters"

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    definition: str  # filtro in formato JSON
class Loan(SQLModel, table=True):
    __tablename__ = "loans"

    id: Optional[int] = Field(default=None, primary_key=True)
    copy_id: int = Field(index=True)
    issue_id: int = Field(index=True)  # serve a riconoscere un id di copia riutilizzato dopo un'eliminazione
    borrower: str = Field(index=True)
    loan_date: date
    notes: Optional[str] = None
    returned_date: Optional[date] = None
    return_notes: Optional[str] = None


@event.listens_for(Copy, "after_delete")
def delete_loans_of_copy(mapper, connection, target):
    """Eliminando una copia si eliminano anche i suoi prestiti."""
    table = Loan.__table__
    connection.execute(table.delete().where(table.c.copy_id == target.id))

class UserProfile(SQLModel, table=True):
    """Profilo dell'utente e opzioni di accesso (stanno nel database degli account, data/app.db)."""

    __tablename__ = "user_profiles"

    user_id: int = Field(foreign_key="users.id", primary_key=True)
    email: Optional[str] = None
    display_name: Optional[str] = None
    role: str = "owner"
    avatar: Optional[str] = None
    require_password: bool = True
    stay_logged_in: bool = True