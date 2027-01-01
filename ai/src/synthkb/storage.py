import os
from functools import lru_cache
from typing import Any, BinaryIO, Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def document_key(sha256: str) -> str:
    """Files are stored by content, so storing the same file twice is harmless."""
    return f"documents/{sha256}.pdf"


class Storage(Protocol):
    def put(self, key: str, file: BinaryIO) -> None: ...

    def get(self, key: str) -> bytes: ...

    def exists(self, key: str) -> bool: ...

    def delete(self, key: str) -> None:
        """Does nothing if there is no such file."""


class S3Storage:
    """A private S3-compatible bucket. Never sets an ACL or creates a URL."""

    def __init__(self, client: Any, bucket: str) -> None:
        self._client = client
        self._bucket = bucket

    def put(self, key: str, file: BinaryIO) -> None:
        kind = "image/webp" if key.endswith(".webp") else "application/pdf"
        self._client.put_object(
            Bucket=self._bucket, Key=key, Body=file, ContentType=kind
        )

    def get(self, key: str) -> bytes:
        return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()

    def exists(self, key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=key)
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
                return False
            raise
        return True

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=key)


@lru_cache
def storage_from_env() -> S3Storage:
    """Credentials and region come from the standard AWS_* variables."""
    bucket = os.environ.get("S3_BUCKET")
    if not bucket:
        raise RuntimeError("S3_BUCKET is not set")
    client = boto3.client(
        "s3",
        endpoint_url=os.environ.get("S3_ENDPOINT_URL") or None,
        config=Config(
            s3={"addressing_style": os.environ.get("S3_ADDRESSING_STYLE") or "path"},
            # Newer checksums are not supported by every S3-compatible service.
            # Workers compare the SHA-256 of what they read.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            connect_timeout=5,
            read_timeout=60,
            retries={"mode": "standard", "max_attempts": 3},
        ),
    )
    return S3Storage(client, bucket)
