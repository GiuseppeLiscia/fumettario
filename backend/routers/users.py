"""Gestione degli account (solo per il proprietario): elenco, nuovo account, password e rimozione."""
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, SQLModel, select

from account_rules import AccountError, check_new_password, clean_username
from account_session import get_profile
from auth import get_current_user, password_hasher
from db import DATA_DIR, get_auth_session, set_aside_user_data
from models import AuthSession, Credentials, User, UserProfile


REMOVED_DIR = DATA_DIR / "account-eliminati"
AVATARS_DIR = DATA_DIR / "avatars"


class NewPassword(SQLModel):
    password: str


def require_owner(
    user: User = Depends(get_current_user), session: Session = Depends(get_auth_session)
) -> User:
    if get_profile(session, user.id).role != "owner":
        raise HTTPException(status_code=403, detail="Solo il proprietario può gestire gli account")
    return user

router = APIRouter(prefix="/api/users", dependencies=[Depends(require_owner)])

def _bad_request(exc: AccountError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=str(exc))


def _describe(session: Session, user: User, me: User) -> dict:
    profile = get_profile(session, user.id)
    return {
        "id": user.id,
        "username": user.username,
        "display_name": profile.display_name,
        "role": profile.role,
        "is_me": user.id == me.id,
    }


@router.get("")
def list_users(owner: User = Depends(require_owner), session: Session = Depends(get_auth_session)):
    users = session.exec(select(User).order_by(User.id)).all()
    return [_describe(session, u, owner) for u in users]


@router.post("")
def create_user(
    data: Credentials,
    owner: User = Depends(require_owner),
    session: Session = Depends(get_auth_session),
):
    try:
        username = clean_username(data.username)
        check_new_password("", data.password)
    except AccountError as exc:
        raise _bad_request(exc) from exc
    taken = {u.username.lower() for u in session.exec(select(User)).all()}
    if username.lower() in taken:
        raise HTTPException(status_code=409, detail="Esiste già un account con questo nome utente")
    user = User(username=username, password_hash=password_hasher.hash(data.password))
    session.add(user)
    session.commit()
    session.refresh(user)

    # Dopo un'eliminazione un identificativo può essere riusato: i dati rimasti di un vecchio
    # account non devono finire al nuovo.
    try:
        set_aside_user_data(user.id, REMOVED_DIR)
    except OSError as exc:
        session.delete(user)
        session.commit()
        raise HTTPException(
            status_code=500,
            detail=f"Non è stato possibile preparare la cartella del nuovo account: {exc}",
        ) from exc

    session.add(UserProfile(user_id=user.id, role="collector"))
    session.commit()
    return _describe(session, user, owner)


@router.put("/{user_id}/password")
def reset_password(
    user_id: int,
    data: NewPassword,
    owner: User = Depends(require_owner),
    session: Session = Depends(get_auth_session),
):
    target = session.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Account non trovato")
    try:
        check_new_password("", data.password)
    except AccountError as exc:
        raise _bad_request(exc) from exc
    target.password_hash = password_hasher.hash(data.password)
    session.add(target)
    for auth in session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all():
        session.delete(auth)  # la persona dovrà rientrare con la nuova password
    session.commit()
    return {"ok": True}


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    owner: User = Depends(require_owner),
    session: Session = Depends(get_auth_session),
):
    if user_id == owner.id:
        raise HTTPException(status_code=400, detail="Non puoi eliminare il tuo account")
    target = session.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Account non trovato")
    for auth in session.exec(select(AuthSession).where(AuthSession.user_id == user_id)).all():
        session.delete(auth)
    profile = session.get(UserProfile, user_id)
    if profile is not None:
        session.delete(profile)
    session.delete(target)
    session.commit()

    # La foto del profilo si cancella; i fumetti no: la cartella va in account-eliminati/
    for avatar in AVATARS_DIR.glob(f"{user_id}.*"):
        avatar.unlink(missing_ok=True)
    try:
        set_aside_user_data(user_id, REMOVED_DIR)
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Account eliminato, ma non è stato possibile spostare i suoi dati: {exc}",
        ) from exc
    return {"ok": True}