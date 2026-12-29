/**
 * 合意用の図の「詳細」で部品に出せる AWS サービスのアイコン。
 * 値は src/assets/icons.ts の型名と同じで、同梱の公式アイコンがあるものに限る。
 * 境界（アカウント・リージョン・VPC・Subnet）や細かなリソースは部品の役割と食い違うため含めない。
 */
export const agreementIconTypes = [
  'aws.alb',
  'aws.api-gateway',
  'aws.beanstalk-environment',
  'aws.cloudfront',
  'aws.cloudwatch',
  'aws.cognito',
  'aws.direct-connect',
  'aws.dynamodb',
  'aws.ec2',
  'aws.ecs',
  'aws.eks',
  'aws.elasticache',
  'aws.iam',
  'aws.identity-center',
  'aws.kms',
  'aws.lambda',
  'aws.privatelink',
  'aws.rds',
  'aws.route53',
  'aws.s3',
  'aws.secrets-manager',
  'aws.sns',
  'aws.sqs',
  'aws.transit-gateway',
  'aws.vpn-connection',
  'aws.waf',
] as const;
export type AgreementIconType = (typeof agreementIconTypes)[number];
export const isAgreementIconType = (value: unknown): value is AgreementIconType =>
  typeof value === 'string' && (agreementIconTypes as readonly string[]).includes(value);
