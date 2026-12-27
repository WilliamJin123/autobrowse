# The logins (credvault designs/2026-12-27-one-login-file-in-s3.md): one gzip object, changed only by
# conditional PUT. Old versions are the way back after a wrong save. Its own bucket: the Mac's
# permanent S3 key (user mac-s3-store) lists its buckets by name, and this one is not on that list.
resource "aws_s3_bucket" "logins" {
  bucket = "${local.prefix}-logins-${data.aws_caller_identity.me.account_id}"
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "logins" {
  bucket = aws_s3_bucket.logins.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "logins" {
  bucket                  = aws_s3_bucket.logins.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "logins" {
  bucket = aws_s3_bucket.logins.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# The AWS-managed key: no monthly fee. The bucket key keeps KMS calls few.
resource "aws_s3_bucket_server_side_encryption_configuration" "logins" {
  bucket = aws_s3_bucket.logins.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
    bucket_key_enabled = true
  }
}

# Only old versions go; the live object never does.
resource "aws_s3_bucket_lifecycle_configuration" "logins" {
  depends_on = [aws_s3_bucket_versioning.logins]
  bucket     = aws_s3_bucket.logins.id
  rule {
    id     = "old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "logins" {
  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.logins.arn, "${aws_s3_bucket.logins.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
  # A write with no condition could go over another machine's save. S3 refuses it, whatever the client.
  statement {
    sid       = "ConditionalWritesOnly"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.logins.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Null"
      variable = "s3:if-match"
      values   = ["true"]
    }
    condition {
      test     = "Null"
      variable = "s3:if-none-match"
      values   = ["true"]
    }
  }
  # The live file is never deleted by a program; lifecycle still clears old versions.
  statement {
    sid       = "NoDeletes"
    effect    = "Deny"
    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]
    resources = ["${aws_s3_bucket.logins.arn}/logins/*", "${aws_s3_bucket.logins.arn}/owners/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }
  # As the papers bucket: whatever another principal's own policy grants, it does not reach the logins.
  statement {
    sid       = "OnlyWilliamAndOwners"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.logins.arn, "${aws_s3_bucket.logins.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "ArnNotLike"
      variable = "aws:PrincipalArn"
      values   = [local.papers_reader, aws_iam_role.owners.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "logins" {
  depends_on = [aws_s3_bucket_public_access_block.logins]
  bucket     = aws_s3_bucket.logins.id
  policy     = data.aws_iam_policy_document.logins.json
}
