# autobrowse's AWS parts: the papers, shots and track buckets, the owners role
# and the env store. The box, ECR and the GitHub OIDC provider are gone
# (wren retired 2026-12-20).
#
# State is local (terraform.tfstate, gitignored): one operator, one environment.

terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = var.name, env = var.env, managed = "terraform" }
  }
}

locals {
  prefix   = "${var.name}-${var.env}"
  ssm_root = "/${var.name}/${var.env}"
}

data "aws_caller_identity" "me" {}
