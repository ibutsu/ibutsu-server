import logging
import time

from connexion.exceptions import OAuthProblem
from flask import current_app
from jwt import decode as jwt_decode, encode as jwt_encode
from jwt.exceptions import InvalidTokenError

from ibutsu_server.db import db
from ibutsu_server.db.models import Token
from ibutsu_server.errors import IbutsuError
from ibutsu_server.util.app_context import with_app_context

# Configure logging
logger = logging.getLogger(__name__)

JWT_ISSUER = "org.ibutsu-project.server"
JWT_SECRET = ""
JWT_LIFETIME_SECONDS = 2592000


@with_app_context
def generate_token(user_id, expires=None):
    """Generate a JWT token using the user_id"""
    timestamp = int(time.time())
    if not expires:
        expires = timestamp + int(
            current_app.config.get("JWT_LIFETIME_SECONDS", JWT_LIFETIME_SECONDS)
        )
    claims = {
        "iss": current_app.config.get("JWT_ISSUER", JWT_ISSUER),
        "iat": timestamp,
        "exp": expires,
        "sub": str(user_id),
    }
    if not JWT_SECRET and not current_app.config.get("JWT_SECRET"):
        raise IbutsuError("JWT_SECRET is not defined in configuration or an environment variable")
    jwt_secret = current_app.config.get("JWT_SECRET") or JWT_SECRET
    return jwt_encode(claims, jwt_secret, algorithm="HS256")


@with_app_context
def decode_token(token):
    """Decode a JWT token to check if it is valid"""
    logger.info("Decoding token with app context")
    jwt_secret = current_app.config.get("JWT_SECRET") or JWT_SECRET
    try:
        decoded_token = jwt_decode(token, jwt_secret, algorithms=["HS256"])
        logger.debug("Token decoded successfully")
    except InvalidTokenError as error:
        logger.error(f"Invalid token error: {error}")
        raise OAuthProblem(detail="Invalid or expired token") from error

    user_id = decoded_token.get("sub")
    if not user_id:
        logger.warning("Token is missing the 'sub' claim")
        raise OAuthProblem(detail="Invalid JWT token")

    stored_token = db.session.execute(
        db.select(Token).where(Token.user_id == user_id, Token.token == token).limit(1)
    ).scalar_one_or_none()
    if stored_token is None:
        logger.warning(f"Presented token is not stored for user ID: {user_id}")
        raise OAuthProblem(detail="Invalid JWT token")
    logger.debug(f"Token validated for user ID: {user_id}")
    return decoded_token
