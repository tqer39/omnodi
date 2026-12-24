# 架空の掲示板の構成。module の中身は、このフォルダーにはない。
resource "aws_vpc" "board" {
  cidr_block = "10.0.0.0/16"
}

resource "aws_subnet" "app" {
  vpc_id     = aws_vpc.board.id
  cidr_block = "10.0.1.0/24"
}

resource "aws_sqs_queue" "posts" {
  name = "sample-posts"
}

module "database" {
  source    = "git::https://git.example.com/sample/database.git"
  subnet_id = aws_subnet.app.id
}
