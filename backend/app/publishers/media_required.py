"""Voor platforms waar PostPilot nog niet zelf op kan plaatsen (TikTok): een nette melding in plaats van een API-fout."""

from app.models import Platform, Post
from app.publishers.base import ConnectedAccount, PublishResult, Publisher


class MediaRequiredPublisher(Publisher):
    def __init__(self, platform: Platform):
        self.platform = platform

    def publish(self, post: Post, account: ConnectedAccount) -> PublishResult:
        return PublishResult(success=False, error="manual_only")
