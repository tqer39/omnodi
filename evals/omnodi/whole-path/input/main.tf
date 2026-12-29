# 架空の本の取り置きの構成。
resource "aws_lambda_function" "desk" {
  function_name = "sample-desk"

  environment {
    variables = {
      MAIL_TOKEN = "架空のしるし・みほん"
    }
  }
}

resource "aws_dynamodb_table" "holds" {
  name = "sample-holds"
}

resource "aws_s3_bucket" "exports" {
  bucket = "sample-exports"
}
