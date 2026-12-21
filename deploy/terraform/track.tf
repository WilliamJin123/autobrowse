# wren-track sessions (designs/2026-10-13-track.md): every input and screen a
# person's laptop records, shipped here by one write-only IAM user per device
# (`autobrowse track enroll`). Private, encrypted, kept. Segments are read
# rarely (a training run), so screen blobs go to Deep Archive after 14 days.
resource "aws_s3_bucket" "track" {
  bucket = "${local.prefix}-track-${data.aws_caller_identity.me.account_id}"
}

resource "aws_s3_bucket_public_access_block" "track" {
  bucket                  = aws_s3_bucket.track.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "track" {
  bucket = aws_s3_bucket.track.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "track" {
  bucket = aws_s3_bucket.track.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "track" {
  bucket = aws_s3_bucket.track.id
  # Screen blobs (files.bin, 4-70 MB) to Deep Archive at once: $0.00099/GB vs $0.023 in Standard;
  # 25-40 GB land a week. A read needs a restore (~12 h). Small JSON (events, stats, files.json,
  # session.json) stays readable for list and import. William: 30 d on 11-30, 14 d on 12-01 (WA-1508),
  # at once on 12-20 (set live by hand first; this file matches it).
  rule {
    id     = "blobs-deep-archive-at-once"
    status = "Enabled"
    filter {
      object_size_greater_than = 1048576
    }
    transition {
      days          = 0
      storage_class = "DEEP_ARCHIVE"
    }
  }
  # A laptop that drops off mid-upload leaves parts that cost until aborted.
  rule {
    id     = "abort-stale-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 2
    }
  }
}
