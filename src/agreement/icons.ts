import type { AgreementIconType } from '../core/agreement-icons.js';
import { agreementIconsReady, registerAgreementIcons } from './icon-store.js';
import alb from '../assets/aws-alb.svg';
import apiGateway from '../assets/aws-api-gateway.svg';
import beanstalk from '../assets/aws-beanstalk.svg';
import cloudfront from '../assets/aws-cloudfront.svg';
import cloudwatch from '../assets/aws-cloudwatch.svg';
import cognito from '../assets/aws-cognito.svg';
import directConnect from '../assets/aws-direct-connect.svg';
import dynamodb from '../assets/aws-dynamodb.svg';
import ec2 from '../assets/aws-ec2.svg';
import ecs from '../assets/aws-ecs.svg';
import eks from '../assets/aws-eks.svg';
import elasticache from '../assets/aws-elasticache.svg';
import iam from '../assets/aws-iam.svg';
import identityCenter from '../assets/aws-identity-center.svg';
import kms from '../assets/aws-kms.svg';
import lambda from '../assets/aws-lambda.svg';
import privatelink from '../assets/aws-privatelink.svg';
import rds from '../assets/aws-rds.svg';
import route53 from '../assets/aws-route53.svg';
import s3 from '../assets/aws-s3.svg';
import secretsManager from '../assets/aws-secrets-manager.svg';
import sns from '../assets/aws-sns.svg';
import sqs from '../assets/aws-sqs.svg';
import transitGateway from '../assets/aws-transit-gateway.svg';
import vpn from '../assets/aws-vpn.svg';
import waf from '../assets/aws-waf.svg';

/**
 * 合意用の図に埋め込むアイコンだけを読み込み、共有 HTML に既存画面の全アイコンを入れない。
 * 型名とファイルの対応は src/assets/icons.ts と同じであることをテストで確かめる。
 * 画面の入口で読み込むと登録される。
 */
export const agreementIcons: Record<AgreementIconType, string> = {
  'aws.alb': alb,
  'aws.api-gateway': apiGateway,
  'aws.beanstalk-environment': beanstalk,
  'aws.cloudfront': cloudfront,
  'aws.cloudwatch': cloudwatch,
  'aws.cognito': cognito,
  'aws.direct-connect': directConnect,
  'aws.dynamodb': dynamodb,
  'aws.ec2': ec2,
  'aws.ecs': ecs,
  'aws.eks': eks,
  'aws.elasticache': elasticache,
  'aws.iam': iam,
  'aws.identity-center': identityCenter,
  'aws.kms': kms,
  'aws.lambda': lambda,
  'aws.privatelink': privatelink,
  'aws.rds': rds,
  'aws.route53': route53,
  'aws.s3': s3,
  'aws.secrets-manager': secretsManager,
  'aws.sns': sns,
  'aws.sqs': sqs,
  'aws.transit-gateway': transitGateway,
  'aws.vpn-connection': vpn,
  'aws.waf': waf,
};
registerAgreementIcons(agreementIcons);
// 書き出しを待たせないよう先に読み込む。失敗しても書き出しのときに読み直す。
agreementIconsReady(Object.keys(agreementIcons) as AgreementIconType[]).catch(() => undefined);
