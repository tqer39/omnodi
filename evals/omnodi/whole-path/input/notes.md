# 架空の本の取り置きの打ち合わせメモ

- 受付は AWS Lambda で動かすと決めた。Terraform では `aws_lambda_function.desk`。
- 台帳は Amazon DynamoDB に置くと決めた。Terraform では `aws_dynamodb_table.holds`。
- 本の用意ができたら、受付が外部のメール送信サービスに頼み、借りる人へ知らせを送る。サービスはまだ選んでいない。Terraform では管理しない。
- 知らせを送れなかったときにどうするかは決めていない。
- 本人を確かめる方法は、次の打ち合わせで決める。
- 借りる人から台帳へ直接つなぐことは、今までどおり止める。
