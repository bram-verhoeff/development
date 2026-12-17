"""Gedeelde logica voor beeld bij posts: omzetten naar JPEG, opslaan en een video afronden."""

import io
import logging
import secrets
import uuid
import warnings
from dataclasses import dataclass

from PIL import Image, ImageOps

from app.models import MediaStatus, PostMedia
from app.services.ai.media import MediaGenerator
from app.services.ai.writer import AIError
from app.services.storage import MEDIA_EXTENSIONS, LogoStorage

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
# Ruim genoeg voor elk platform, en het bestand blijft onder de 5 MB die X toestaat
MAX_SIDE = 2048


@dataclass(frozen=True)
class JpegImage:
    data: bytes
    width: int
    height: int


def to_jpeg(data: bytes) -> JpegImage | None:
    """Maakt er een JPEG van (het enige formaat dat elk platform accepteert), zonder metadata zoals locatie.

    Geeft None als het bestand geen leesbare afbeelding is.
    """
    try:
        with warnings.catch_warnings():
            # Extreem grote afbeeldingen ("decompression bomb") weigeren in plaats van alleen waarschuwen
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            image = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
            image.thumbnail((MAX_SIDE, MAX_SIDE))
            # Altijd op een nieuw vel: zo gaat er geen metadata mee en worden doorzichtige delen wit
            rgba = image.convert("RGBA")
            sheet = Image.new("RGB", rgba.size, "white")
            sheet.paste(rgba, mask=rgba.getchannel("A"))
            out = io.BytesIO()
            sheet.save(out, "JPEG", quality=90)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return None
    return JpegImage(out.getvalue(), *sheet.size)


def store(storage: LogoStorage, user_id: uuid.UUID, post_id: int, data: bytes, mime_type: str) -> str:
    """Slaat het bestand op en geeft de publieke URL terug. Gooit StorageError."""
    ext = MEDIA_EXTENSIONS.get(mime_type, "bin")
    return storage.upload(f"{user_id}/{post_id}-{secrets.token_hex(6)}.{ext}", data, mime_type)


def refresh_video(media: PostMedia, generator: MediaGenerator, storage: LogoStorage, user_id: uuid.UUID) -> None:
    """Vraagt één keer de status van een video op en rondt hem af als hij klaar is. Gooit StorageError."""
    try:
        result = generator.check_video(media.operation_name)
    except AIError as e:
        # Tijdelijke storing: blijft "pending", later opnieuw proberen
        if e.status < 500 and e.status != 429:
            media.status, media.error = MediaStatus.FAILED, e.code
        return
    if not result.done:
        return
    if result.error or result.file is None:
        media.status, media.error = MediaStatus.FAILED, result.error or "media_failed"
        return
    media.url = store(storage, user_id, media.post_id, result.file.data, result.file.mime_type)
    media.mime_type = result.file.mime_type
    media.status = MediaStatus.READY
