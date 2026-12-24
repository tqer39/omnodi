import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  importTerraformJSON,
  importTerraformRepository,
  TerraformInputError,
} from '../src/terraform/index.js';
const repository = new URL('../examples/terraform', import.meta.url).pathname;
// betterleaks の generic-password は「password: '文字列'」を拾うので、漏れ検査用の値は変数で渡す。
const sentinel = 'SENTINEL';
const fixture = async () => JSON.parse(await readFile(repository + '/fixture-plan.json', 'utf8'));
test('plan instances, source mapping, route evidence and SG associations preserve meaning', async () => {
  const d = await importTerraformRepository({ repository, json: 'fixture-plan.json' });
  const byAddress = (address: string) =>
    d.resources.find((r) => r.provenance?.address === address)!;
  assert.equal(byAddress('aws_instance.worker[0]').provenance?.kind, 'plan');
  assert.equal(byAddress('aws_instance.worker[0]').provenance?.file, 'main.tf');
  assert.equal(
    byAddress('module.network.aws_subnet.public["a"]').attributes.subnetVisibility,
    'public',
  );
  assert.equal(
    byAddress('module.network.aws_subnet.public["c"]').attributes.subnetVisibility,
    'unknown',
  );
  assert.equal(byAddress('aws_instance.worker[0]').attributes.placement, 'actual');
  assert.equal(byAddress('aws_lb.web').attributes.placement, 'configuration');
  assert.equal((byAddress('aws_security_group.app').attributes.members as string[]).length, 3);
  assert.equal(d.resources.filter((r) => r.type === 'account').length, 0);
  assert.ok(
    byAddress('aws_instance.worker[0]').unresolved?.some((v) => v.includes('availability_zone')),
  );
  assert.ok(d.connections.some((e) => e.kind === 'dependency'));
  assert.ok(d.connections.every((e) => e.kind !== 'traffic'));
  assert.ok(d.resources.every((r) => /^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(r.id)));
});
test('state distinct from plan and unsupported format rejects safely', async () => {
  const d = await importTerraformRepository({ repository, json: 'fixture-state.json' });
  assert.ok(d.resources.every((r) => r.provenance?.kind === 'state'));
  assert.throws(() => importTerraformJSON({ format_version: '2.0', values: {} }), /format_version/);
  assert.throws(() => importTerraformJSON({ version: 4, resources: [] }), /format_version/);
});
test('arbitrary attributes, tags and sensitive nested permitted attributes never leak', async () => {
  const input = await fixture();
  const r = input.planned_values.root_module.resources[1];
  Object.assign(r.values, {
    password: sentinel,
    description: 'SENTINEL',
    tags: { Name: 'SENTINEL' },
    user_data: 'SENTINEL',
    availability_zone: 'ap-northeast-1a',
    subnet_id: 'SENTINEL',
  });
  r.sensitive_values = { availability_zone: true, subnet_id: true };
  input.resource_changes[0].change.after_sensitive = { instance_type: true };
  const d = importTerraformJSON(input);
  assert.ok(!JSON.stringify(d).includes('SENTINEL'));
  assert.equal(
    d.resources.find((resource) => resource.provenance?.address === r.address)?.attributes
      .instance_type,
    undefined,
  );
  assert.equal(
    d.resources.find((resource) => resource.provenance?.address === r.address)?.attributes
      .availability_zone,
    undefined,
  );
});
test('static local modules match files; repeats remain unresolved and literals safe', async () => {
  const d = await importTerraformRepository({ repository });
  const worker = d.resources.find((r) => r.provenance?.address === 'aws_instance.worker')!;
  assert.equal(worker.provenance?.kind, 'static');
  assert.equal(worker.attributes.instance_type, 't3.micro');
  assert.ok(worker.unresolved?.some((v) => v.includes('count / for_each')));
  assert.equal(
    d.resources.find((r) => r.provenance?.address === 'module.network.aws_vpc.main')?.provenance
      ?.file,
    'modules/network/main.tf',
  );
});
test('whole resource sensitive masks and nested network masks suppress every value', async () => {
  for (const mask of ['sensitive_values', 'after_sensitive']) {
    const input = await fixture();
    const resource = input.planned_values.root_module.resources[1];
    if (mask === 'sensitive_values') resource.sensitive_values = true;
    else input.resource_changes[0].change.after_sensitive = true;
    const d = importTerraformJSON(input);
    const worker = d.resources.find((r) => r.provenance?.address === resource.address)!;
    assert.equal(worker.attributes.instance_type, undefined);
    assert.equal(worker.attributes.subnets, undefined);
  }
  const input = await fixture();
  input.planned_values.root_module.resources.push({
    address: 'aws_ecs_service.api',
    type: 'aws_ecs_service',
    values: {
      network_configuration: [{ subnets: ['subnet-private'], security_groups: ['sg-demo'] }],
    },
    sensitive_values: { network_configuration: [{ subnets: true }] },
  });
  const d = importTerraformJSON(input);
  const service = d.resources.find((r) => r.provenance?.address === 'aws_ecs_service.api')!;
  assert.equal(service.attributes.subnets, undefined);
  assert.ok(!d.connections.some((e) => e.source === service.id));
});
test('after_sensitive false cannot clear sensitive_values true', async () => {
  const input = await fixture();
  const r = input.planned_values.root_module.resources[1];
  r.sensitive_values = { instance_type: true };
  input.resource_changes[0].change.after_sensitive = { instance_type: false };
  const d = importTerraformJSON(input);
  assert.equal(
    d.resources.find((resource) => resource.provenance?.address === r.address)?.attributes
      .instance_type,
    undefined,
  );
});
test('Terraform DSL roundtrip retains kind, addresses, source and relationships', async () => {
  const { serializeDSL } = await import('../src/core/serialize.js');
  const { parseDSL } = await import('../src/core/parser.js');
  const original = await importTerraformRepository({ repository, json: 'fixture-plan.json' });
  const result = parseDSL(serializeDSL(original));
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  const provenance = (resources: typeof original.resources) =>
    Object.fromEntries(resources.map((r) => [r.id, JSON.parse(JSON.stringify(r.provenance))]));
  assert.deepEqual(provenance(result.diagram!.resources), provenance(original.resources));
  assert.equal(result.diagram?.connections.length, original.connections.length);
});

test('RDS subnet-group is configuration and does not imply actual subnet placement', async () => {
  const input = await fixture();
  input.planned_values.root_module.resources.push(
    {
      address: 'aws_db_subnet_group.db',
      type: 'aws_db_subnet_group',
      values: { name: 'db-group', subnet_ids: ['subnet-private', 'subnet-public-c'] },
    },
    {
      address: 'aws_db_instance.db',
      type: 'aws_db_instance',
      values: {
        db_subnet_group_name: 'db-group',
        engine: 'postgres',
        vpc_security_group_ids: ['sg-demo'],
        password: sentinel,
      },
    },
  );
  const d = importTerraformJSON(input);
  const db = d.resources.find((r) => r.provenance?.address === 'aws_db_instance.db')!;
  assert.equal(db.attributes.placement, 'configuration');
  assert.equal((db.attributes.subnets as string[]).length, 2);
  assert.equal(db.parentId, undefined);
  assert.ok(!JSON.stringify(d).includes('SENTINEL'));
});
test('same-name RDS subnet groups across aliases remain unresolved', async () => {
  const input = await fixture();
  input.planned_values.root_module.resources.push(
    {
      address: 'aws_db_subnet_group.east',
      type: 'aws_db_subnet_group',
      values: { name: 'duplicate-group', subnet_ids: ['subnet-private'] },
    },
    {
      address: 'aws_db_subnet_group.west',
      type: 'aws_db_subnet_group',
      values: { name: 'duplicate-group', subnet_ids: ['subnet-public-c'] },
    },
    {
      address: 'aws_db_instance.west',
      type: 'aws_db_instance',
      values: { db_subnet_group_name: 'duplicate-group' },
    },
  );
  input.configuration.root_module.resources.push(
    { address: 'aws_db_subnet_group.east', provider_config_key: 'aws.east' },
    { address: 'aws_db_subnet_group.west', provider_config_key: 'aws.west' },
    { address: 'aws_db_instance.west', provider_config_key: 'aws.west' },
  );
  const d = importTerraformJSON(input);
  const db = d.resources.find((r) => r.provenance?.address === 'aws_db_instance.west')!;
  assert.equal(db.attributes.subnets, undefined);
  assert.ok(db.unresolved?.some((message) => message.includes('候補が複数')));
  assert.ok(!d.connections.some((edge) => edge.source === db.id));
});
test('absent and partially absent topology targets remain explicitly unresolved without leaking values', async () => {
  const input = await fixture();
  input.planned_values.root_module.resources.push(
    {
      address: 'aws_instance.orphan',
      type: 'aws_instance',
      values: { subnet_id: 'SUBNET_SENTINEL', vpc_security_group_ids: ['sg-demo', 'SG_SENTINEL'] },
    },
    { address: 'aws_subnet.orphan', type: 'aws_subnet', values: { vpc_id: 'VPC_SENTINEL' } },
    {
      address: 'aws_ecs_service.orphan',
      type: 'aws_ecs_service',
      values: {
        network_configuration: [
          { subnets: ['subnet-private', 'SUBNET_SENTINEL'], security_groups: ['SG_SENTINEL'] },
        ],
      },
    },
  );
  const d = importTerraformJSON(input);
  const orphan = d.resources.find((r) => r.provenance?.address === 'aws_instance.orphan')!;
  assert.ok(orphan.unresolved?.includes('Subnet の関連先は未解決'));
  assert.ok(orphan.unresolved?.includes('Security Group の関連先は未解決'));
  assert.ok(
    d.resources
      .find((r) => r.provenance?.address === 'aws_subnet.orphan')
      ?.unresolved?.includes('VPC の関連先は未解決'),
  );
  const ecs = d.resources.find((r) => r.provenance?.address === 'aws_ecs_service.orphan')!;
  assert.ok(ecs.unresolved?.includes('Subnet の関連先は未解決'));
  assert.ok(ecs.unresolved?.includes('Security Group の関連先は未解決'));
  assert.equal((ecs.attributes.subnets as string[]).length, 1);
  assert.ok(!JSON.stringify(d).includes('SENTINEL'));
});
test('static indexed repeated subnet reference cannot classify all declared instances public', async () => {
  const d = await importTerraformRepository({ repository });
  const subnet = d.resources.find(
    (r) => r.provenance?.address === 'module.network.aws_subnet.public',
  )!;
  assert.equal(subnet.attributes.subnetVisibility, 'unknown');
  assert.ok(subnet.unresolved?.some((message) => message.includes('for_each')));
  const association = d.resources.find(
    (r) => r.provenance?.address === 'module.network.aws_route_table_association.public',
  )!;
  assert.ok(association.unresolved?.some((message) => message.includes('未確定')));
});

test('Git loose, packed and common refs accept only commit hashes and never disclose arbitrary contents', async () => {
  for (const kind of ['detached', 'loose', 'packed', 'common']) {
    const temporary = await mkdtemp(path.join(tmpdir(), 'omnodi-commit-'));
    try {
      await writeFile(path.join(temporary, 'main.tf'), 'resource "aws_vpc" "main" {}\n');
      await mkdir(path.join(temporary, '.git', 'refs', 'heads'), { recursive: true });
      await writeFile(
        path.join(temporary, '.git', 'HEAD'),
        kind === 'detached' ? 'SECRET_SENTINEL' : 'ref: refs/heads/main',
      );
      if (kind === 'loose')
        await writeFile(path.join(temporary, '.git', 'refs', 'heads', 'main'), 'SECRET_SENTINEL');
      if (kind === 'packed')
        await writeFile(
          path.join(temporary, '.git', 'packed-refs'),
          'SECRET_SENTINEL refs/heads/main\n',
        );
      if (kind === 'common') {
        await mkdir(path.join(temporary, 'common', 'refs', 'heads'), { recursive: true });
        await writeFile(path.join(temporary, '.git', 'commondir'), '../common');
        await writeFile(path.join(temporary, 'common', 'refs', 'heads', 'main'), 'SECRET_SENTINEL');
      }
      const diagram = await importTerraformRepository({ repository: temporary });
      assert.equal(diagram.resources[0]?.provenance?.commit, undefined);
      assert.ok(!JSON.stringify(diagram).includes('SECRET_SENTINEL'));
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
});
test('Git ref traversal is rejected even when target contents look like a commit hash', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'omnodi-traversal-'));
  const hash = 'a'.repeat(40);
  try {
    await writeFile(path.join(temporary, 'main.tf'), 'resource "aws_vpc" "main" {}\n');
    await mkdir(path.join(temporary, '.git', 'refs'), { recursive: true });
    await writeFile(path.join(temporary, 'outside'), hash);
    for (const ref of ['../outside', 'refs/../../outside']) {
      await writeFile(path.join(temporary, '.git', 'HEAD'), 'ref: ' + ref);
      assert.equal(
        (await importTerraformRepository({ repository: temporary })).resources[0]?.provenance
          ?.commit,
        undefined,
      );
    }
    await writeFile(path.join(temporary, '.git', 'HEAD'), hash);
    assert.equal(
      (await importTerraformRepository({ repository: temporary })).resources[0]?.provenance?.commit,
      hash,
    );
    await mkdir(path.join(temporary, '.git', 'refs', 'heads'));
    await writeFile(path.join(temporary, '.git', 'HEAD'), 'ref: refs/heads/main');
    await writeFile(path.join(temporary, '.git', 'refs', 'heads', 'main'), hash);
    assert.equal(
      (await importTerraformRepository({ repository: temporary })).resources[0]?.provenance?.commit,
      hash,
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test('ECS の cluster/service/task definition と Beanstalk の application/environment/version を分離する', () => {
  const resources = [
    {
      address: 'aws_ecs_cluster.main',
      type: 'aws_ecs_cluster',
      values: { id: 'cluster-id', arn: 'cluster-arn' },
    },
    {
      address: 'aws_ecs_task_definition.api',
      type: 'aws_ecs_task_definition',
      values: { arn: 'definition-arn', container_definitions: 'SECRET_SENTINEL' },
    },
    {
      address: 'aws_ecs_service.api',
      type: 'aws_ecs_service',
      values: { cluster: 'cluster-arn', task_definition: 'definition-arn' },
    },
    {
      address: 'aws_elastic_beanstalk_application.web',
      type: 'aws_elastic_beanstalk_application',
      values: { name: 'web' },
    },
    {
      address: 'aws_elastic_beanstalk_application_version.v3',
      type: 'aws_elastic_beanstalk_application_version',
      values: { application: 'web', name: 'v3', bucket: 'SECRET_SENTINEL' },
    },
    {
      address: 'aws_elastic_beanstalk_environment.prod',
      type: 'aws_elastic_beanstalk_environment',
      values: { application: 'web', version_label: 'v3', setting: [{ value: 'SECRET_SENTINEL' }] },
    },
  ];
  const input = { format_version: '1.0', values: { root_module: { resources } } };
  const diagram = importTerraformJSON(input);
  const by = (type: string) => diagram.resources.find((r) => r.type === type)!;
  assert.equal(by('aws.ecs-service').parentId, by('aws.ecs-cluster').id);
  assert.equal(by('aws.ecs-task-definition').parentId, undefined);
  assert.equal(by('aws.beanstalk-environment').parentId, by('aws.beanstalk-application').id);
  assert.equal(by('aws.beanstalk-version').parentId, by('aws.beanstalk-application').id);
  assert.ok(
    diagram.connections.some(
      (e) =>
        e.source === by('aws.ecs-service').id &&
        e.target === by('aws.ecs-task-definition').id &&
        e.kind === 'dependency',
    ),
  );
  assert.ok(
    diagram.connections.some(
      (e) =>
        e.source === by('aws.beanstalk-environment').id &&
        e.target === by('aws.beanstalk-version').id,
    ),
  );
  assert.ok(diagram.connections.every((e) => e.kind !== 'traffic'));
  assert.ok(!JSON.stringify(diagram).includes('SECRET_SENTINEL'));
  assert.equal(diagram.resources.length, resources.length); // 稼働タスク・管理下EC2を推測生成しない。
  resources.push({
    address: 'aws_ecs_cluster.other',
    type: 'aws_ecs_cluster',
    values: { id: 'cluster-id', arn: 'cluster-arn' },
  });
  const ambiguous = importTerraformJSON(input).resources.find((r) => r.type === 'aws.ecs-service')!;
  assert.equal(ambiguous.parentId, undefined);
  assert.ok(ambiguous.unresolved?.includes('cluster の関連先は候補が複数あり未解決'));
});

test('ECS 関連先の機密・未確定値を使わず、異なる版やアプリに誤接続しない', () => {
  for (const mask of ['sensitive_values', 'after_unknown']) {
    const address = 'aws_ecs_service.api';
    const resources = [
      { address: 'aws_ecs_cluster.main', type: 'aws_ecs_cluster', values: { arn: 'cluster-arn' } },
      {
        address: 'aws_ecs_task_definition.api',
        type: 'aws_ecs_task_definition',
        values: { arn: 'definition:12' },
      },
      {
        address,
        type: 'aws_ecs_service',
        values: { cluster: 'cluster-arn', task_definition: 'definition:13' },
        ...(mask === 'sensitive_values' ? { sensitive_values: { cluster: true } } : {}),
      },
    ];
    const diagram = importTerraformJSON({
      format_version: '1.0',
      planned_values: { root_module: { resources } },
      resource_changes: [
        { address, change: { after_unknown: mask === 'after_unknown' ? { cluster: true } : {} } },
      ],
    });
    const service = diagram.resources.find((r) => r.type === 'aws.ecs-service')!;
    assert.equal(service.parentId, undefined);
    assert.ok(service.unresolved?.includes('task_definition の関連先は未解決'));
    assert.equal(diagram.connections.length, 0);
  }
  const diagram = importTerraformJSON({
    format_version: '1.0',
    values: {
      root_module: {
        resources: [
          {
            address: 'aws_elastic_beanstalk_application_version.other',
            type: 'aws_elastic_beanstalk_application_version',
            values: { name: 'v3', application: 'other' },
          },
          {
            address: 'aws_elastic_beanstalk_environment.web',
            type: 'aws_elastic_beanstalk_environment',
            values: { application: 'web', version_label: 'v3' },
          },
        ],
      },
    },
  });
  assert.equal(diagram.connections.length, 0);
});

test('ECS・Beanstalk の静的直接参照を解決し、全体未確定のplanを関連解決に使わない', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'omnodi-ecs-'));
  try {
    await writeFile(
      path.join(temporary, 'main.tf'),
      `
resource "aws_ecs_cluster" "main" {}
resource "aws_ecs_task_definition" "api" {}
resource "aws_ecs_service" "api" {
  cluster = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.api.arn
}
resource "aws_elastic_beanstalk_application" "web" {}
resource "aws_elastic_beanstalk_environment" "prod" {
  application = aws_elastic_beanstalk_application.web.name
}
`,
    );
    const diagram = await importTerraformRepository({ repository: temporary });
    const by = (type: string) => diagram.resources.find((r) => r.type === type)!;
    assert.equal(by('aws.ecs-service').parentId, by('aws.ecs-cluster').id);
    assert.equal(by('aws.beanstalk-environment').parentId, by('aws.beanstalk-application').id);
    assert.ok(
      diagram.connections.some(
        (e) =>
          e.source === by('aws.ecs-service').id &&
          e.target === by('aws.ecs-task-definition').id &&
          e.attributes.label === 'task-definition',
      ),
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  const diagram = importTerraformJSON({
    format_version: '1.0',
    planned_values: {
      root_module: {
        resources: [
          {
            address: 'aws_ecs_cluster.main',
            type: 'aws_ecs_cluster',
            values: { arn: 'cluster-arn' },
          },
          {
            address: 'aws_ecs_service.api',
            type: 'aws_ecs_service',
            values: { cluster: 'cluster-arn' },
          },
        ],
      },
    },
    resource_changes: [{ address: 'aws_ecs_service.api', change: { after_unknown: true } }],
  });
  assert.equal(diagram.resources.find((r) => r.type === 'aws.ecs-service')?.parentId, undefined);
});

const transitFixture = (): {
  format_version: string;
  values: {
    root_module: {
      resources: { address: string; type: string; values: Record<string, unknown> }[];
    };
  };
} => ({
  format_version: '1.0',
  values: {
    root_module: {
      resources: [
        {
          address: 'aws_ec2_transit_gateway.hub',
          type: 'aws_ec2_transit_gateway',
          values: { id: 'tgw-1', arn: 'tgw-arn' },
        },
        { address: 'aws_vpc.prod', type: 'aws_vpc', values: { id: 'vpc-prod' } },
        {
          address: 'aws_ec2_transit_gateway_vpc_attachment.prod',
          type: 'aws_ec2_transit_gateway_vpc_attachment',
          values: { id: 'attach-1', transit_gateway_id: 'tgw-1', vpc_id: 'vpc-prod' },
        },
        {
          address: 'aws_ec2_transit_gateway_route_table.rt',
          type: 'aws_ec2_transit_gateway_route_table',
          values: { id: 'rt-1', transit_gateway_id: 'tgw-1' },
        },
        {
          address: 'aws_ec2_transit_gateway_route_table_association.prod',
          type: 'aws_ec2_transit_gateway_route_table_association',
          values: {
            transit_gateway_route_table_id: 'rt-1',
            transit_gateway_attachment_id: 'attach-1',
          },
        },
        {
          address: 'aws_ec2_transit_gateway_route_table_propagation.prod',
          type: 'aws_ec2_transit_gateway_route_table_propagation',
          values: {
            transit_gateway_route_table_id: 'rt-1',
            transit_gateway_attachment_id: 'attach-1',
          },
        },
        {
          address: 'aws_ram_resource_share.hub',
          type: 'aws_ram_resource_share',
          values: { arn: 'share-arn' },
        },
        {
          address: 'aws_ram_resource_association.hub',
          type: 'aws_ram_resource_association',
          values: { resource_share_arn: 'share-arn', resource_arn: 'tgw-arn' },
        },
        {
          address: 'aws_ram_principal_association.prod',
          type: 'aws_ram_principal_association',
          values: { resource_share_arn: 'share-arn', principal: 'PRINCIPAL_SENTINEL' },
        },
        {
          address: 'aws_customer_gateway.google',
          type: 'aws_customer_gateway',
          values: { id: 'cgw-1', ip_address: 'IP_SENTINEL' },
        },
        {
          address: 'aws_vpn_connection.google',
          type: 'aws_vpn_connection',
          values: {
            id: 'vpn-1',
            transit_gateway_id: 'tgw-1',
            customer_gateway_id: 'cgw-1',
            transit_gateway_attachment_id: 'vpn-attach-1',
            tunnel1_preshared_key: 'SECRET_SENTINEL',
            customer_gateway_configuration: 'SECRET_SENTINEL',
          },
        },
        {
          address: 'google_compute_network.main',
          type: 'google_compute_network',
          values: { self_link: 'https://compute.test/projects/p/global/networks/main' },
        },
        {
          address: 'google_compute_ha_vpn_gateway.google',
          type: 'google_compute_ha_vpn_gateway',
          values: {
            self_link: 'ha-link',
            network: 'https://compute.test/projects/p/global/networks/main',
            region: 'asia-northeast1',
          },
        },
        {
          address: 'google_compute_external_vpn_gateway.aws',
          type: 'google_compute_external_vpn_gateway',
          values: { self_link: 'peer-link', interface: [{ ip_address: 'IP_SENTINEL' }] },
        },
        {
          address: 'google_compute_router.main',
          type: 'google_compute_router',
          values: {
            name: 'main',
            project: 'p',
            region: 'asia-northeast1',
            network: 'https://compute.test/projects/p/global/networks/main',
          },
        },
        {
          address: 'google_compute_vpn_tunnel.a',
          type: 'google_compute_vpn_tunnel',
          values: {
            self_link: 'tunnel-link',
            vpn_gateway: 'ha-link',
            peer_external_gateway: 'peer-link',
            router: 'main',
            project: 'p',
            region: 'asia-northeast1',
            shared_secret: 'SECRET_SENTINEL',
          },
        },
        {
          address: 'google_compute_router_interface.a',
          type: 'google_compute_router_interface',
          values: {
            name: 'if-a',
            router: 'main',
            vpn_tunnel: 'tunnel-link',
            project: 'p',
            region: 'asia-northeast1',
          },
        },
        {
          address: 'google_compute_router_peer.a',
          type: 'google_compute_router_peer',
          values: {
            router: 'main',
            interface: 'if-a',
            project: 'p',
            region: 'asia-northeast1',
            peer_ip_address: 'IP_SENTINEL',
          },
        },
      ],
    },
  },
});

test('TGW/RAM/AWS VPN/Google HA VPN の参照を解決し、共有を通信やアカウント所属と誤認しない', () => {
  const diagram = importTerraformJSON(transitFixture());
  const labels = diagram.connections.map((e) => e.attributes.label);
  for (const label of [
    'attached-transit-gateway',
    'vpc',
    'associated-route-table',
    'route-table-association',
    'route-propagation',
    'resource-share',
    'shared-resource',
    'principal-share',
    'vpn-transit-gateway',
    'customer-gateway',
    'vpn-network',
    'external-vpn-peer',
    'ha-vpn-gateway',
    'tunnel-router',
    'interface-router',
    'interface-tunnel',
    'bgp-router',
    'bgp-interface',
  ])
    assert.ok(labels.includes(label), String(label));
  assert.ok(diagram.connections.every((e) => e.kind === 'association'));
  assert.ok(diagram.resources.every((r) => r.parentId === undefined));
  assert.equal(diagram.resources.filter((r) => r.type === 'account').length, 0);
  assert.equal(
    diagram.resources.find((r) => r.type === 'gcp.ha-vpn')?.attributes.region,
    'asia-northeast1',
  );
  assert.ok(!JSON.stringify(diagram).includes('SENTINEL'));
});

test('TGW/VPN の機密・未確定・曖昧な参照、別プロジェクトの同名Routerを接続しない', () => {
  const input = transitFixture();
  input.values.root_module.resources.push({
    address: 'aws_vpc.other',
    type: 'aws_vpc',
    values: { id: 'vpc-prod' },
  });
  input.values.root_module.resources.push({
    address: 'google_compute_router.other',
    type: 'google_compute_router',
    values: { name: 'main', project: 'q', region: 'asia-northeast1' },
  });
  const diagram = importTerraformJSON(input);
  const attachment = diagram.resources.find((r) => r.type === 'aws.tgw-attachment')!;
  assert.ok(attachment.unresolved?.includes('VPC の関連先は未解決'));
  const tunnel = diagram.resources.find((r) => r.type === 'gcp.vpn-tunnel')!;
  assert.equal(
    diagram.connections.filter(
      (e) => e.source === tunnel.id && e.attributes.label === 'tunnel-router',
    ).length,
    1,
  );
  for (const key of ['transit_gateway_id', 'customer_gateway_id']) {
    const masked = transitFixture();
    const vpn = masked.values.root_module.resources.find((r) => r.type === 'aws_vpn_connection')!;
    Object.assign(vpn, { sensitive_values: { [key]: true } });
    const result = importTerraformJSON(masked);
    const id = result.resources.find((r) => r.type === 'aws.vpn-connection')!.id;
    assert.equal(result.connections.filter((e) => e.source === id).length, 1);
  }
  const masked = transitFixture();
  const tunnelResource = masked.values.root_module.resources.find(
    (r) => r.type === 'google_compute_vpn_tunnel',
  )!;
  Object.assign(tunnelResource, {
    sensitive_values: { vpn_gateway: true, peer_external_gateway: true, router: true },
  });
  const result = importTerraformJSON(masked);
  const id = result.resources.find((r) => r.type === 'gcp.vpn-tunnel')!.id;
  assert.equal(result.connections.filter((e) => e.source === id).length, 0);
});

test('VPNのattachment IDによる経路関連を解決し、planの未確定値では接続しない', () => {
  const input = transitFixture();
  const association = input.values.root_module.resources.find(
    (r) => r.type === 'aws_ec2_transit_gateway_route_table_association',
  )!;
  association.values.transit_gateway_attachment_id = 'vpn-attach-1';
  const diagram = importTerraformJSON(input);
  const source = diagram.resources.find((r) => r.provenance?.address === association.address)!.id;
  const target = diagram.resources.find((r) => r.type === 'aws.vpn-connection')!.id;
  assert.ok(
    diagram.connections.some(
      (e) =>
        e.source === source &&
        e.target === target &&
        e.attributes.label === 'route-table-association',
    ),
  );
  const masked = importTerraformJSON({
    format_version: '1.0',
    planned_values: input.values,
    resource_changes: [
      {
        address: association.address,
        change: {
          after_unknown: { transit_gateway_attachment_id: true },
        },
      },
    ],
  });
  assert.ok(
    !masked.connections.some(
      (e) => e.source === source && e.attributes.label === 'route-table-association',
    ),
  );
});

test('Google VPNの静的直接参照を解決し、shared_secretを表示モデルに含めない', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'omnodi-vpn-'));
  try {
    await writeFile(
      path.join(temporary, 'main.tf'),
      `
resource "google_compute_ha_vpn_gateway" "main" {}
resource "google_compute_router" "main" {}
resource "google_compute_vpn_tunnel" "main" {
  vpn_gateway = google_compute_ha_vpn_gateway.main.id
  router = google_compute_router.main.name
  shared_secret = "SECRET_SENTINEL"
}
`,
    );
    const diagram = await importTerraformRepository({ repository: temporary });
    assert.ok(diagram.connections.some((e) => e.attributes.label === 'ha-vpn-gateway'));
    assert.ok(diagram.connections.some((e) => e.attributes.label === 'tunnel-router'));
    assert.ok(!JSON.stringify(diagram).includes('SECRET_SENTINEL'));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

const organizationFixture = () => ({
  format_version: '1.0',
  values: {
    root_module: {
      resources: [
        {
          address: 'aws_organizations_organization.main',
          type: 'aws_organizations_organization',
          values: {
            id: 'o-main',
            roots: [{ id: 'r-main' }],
            accounts: [{ email: 'EMAIL_SENTINEL' }],
          },
        },
        {
          address: 'aws_organizations_organizational_unit.platform',
          type: 'aws_organizations_organizational_unit',
          values: { id: 'ou-platform', parent_id: 'r-main' },
        },
        {
          address: 'aws_organizations_organizational_unit.prod',
          type: 'aws_organizations_organizational_unit',
          values: { id: 'ou-prod', parent_id: 'ou-platform' },
        },
        {
          address: 'aws_organizations_account.prod',
          type: 'aws_organizations_account',
          values: { id: '123456789012', parent_id: 'ou-prod', email: 'EMAIL_SENTINEL' },
        },
        {
          address: 'aws_organizations_policy.scp',
          type: 'aws_organizations_policy',
          values: { id: 'p-scp', type: 'SERVICE_CONTROL_POLICY', content: 'CONTENT_SENTINEL' },
        },
        {
          address: 'aws_organizations_policy_attachment.prod',
          type: 'aws_organizations_policy_attachment',
          values: { policy_id: 'p-scp', target_id: 'ou-prod' },
        },
      ],
    },
  },
});

test('OrganizationsのRootと入れ子OU/accountの所属、ポリシー設定を保持し機密内容を除外する', () => {
  const diagram = importTerraformJSON(organizationFixture());
  const by = (address: string) => diagram.resources.find((r) => r.provenance?.address === address)!;
  const org = by('aws_organizations_organization.main');
  const root = diagram.resources.find((r) => r.type === 'aws.organization-root')!;
  const ou = by('aws_organizations_organizational_unit.platform');
  const prod = by('aws_organizations_organizational_unit.prod');
  const account = by('aws_organizations_account.prod');
  assert.equal(root.parentId, org.id);
  assert.equal(ou.parentId, root.id);
  assert.equal(prod.parentId, ou.id);
  assert.equal(account.parentId, prod.id);
  assert.equal(account.type, 'aws.organization-account');
  assert.equal(
    by('aws_organizations_policy.scp').attributes['meta.policyType'],
    'SERVICE_CONTROL_POLICY',
  );
  assert.equal(diagram.connections.length, 2);
  assert.ok(diagram.connections.every((e) => e.kind === 'association'));
  assert.ok(!JSON.stringify(diagram).includes('SENTINEL'));
});

test('Organizationsの不明・機密・曖昧・循環した所属はRootやOUへ推測接続しない', () => {
  const input = organizationFixture();
  const resources = input.values.root_module.resources;
  resources[1]!.values.parent_id = 'ou-prod';
  const cycle = importTerraformJSON(input);
  assert.ok(
    cycle.resources
      .filter((r) => r.type === 'aws.organizational-unit')
      .every((r) => r.parentId === undefined),
  );
  assert.equal(
    cycle.resources.find((r) => r.type === 'aws.organization-account')?.parentId,
    undefined,
  );
  for (const mask of ['sensitive', 'unknown', 'absent', 'duplicate']) {
    const input = organizationFixture();
    const rs = input.values.root_module.resources;
    if (mask === 'absent') delete rs[3]!.values.parent_id;
    if (mask === 'sensitive') Object.assign(rs[3]!, { sensitive_values: { parent_id: true } });
    if (mask === 'duplicate')
      rs.push({ ...rs[2]!, address: 'aws_organizations_organizational_unit.duplicate' });
    const diagram = importTerraformJSON(
      mask === 'unknown'
        ? {
            format_version: '1.0',
            planned_values: input.values,
            resource_changes: [
              { address: rs[3]!.address, change: { after_unknown: { parent_id: true } } },
            ],
          }
        : input,
    );
    assert.equal(
      diagram.resources.find((r) => r.type === 'aws.organization-account')?.parentId,
      undefined,
      mask,
    );
  }
  const masked = organizationFixture();
  Object.assign(masked.values.root_module.resources[0]!, { sensitive_values: { roots: true } });
  assert.equal(
    importTerraformJSON(masked).resources.filter((r) => r.type === 'aws.organization-root').length,
    0,
  );
  const named = organizationFixture();
  Object.assign(named.values.root_module.resources[2]!.values, { name: 'display-only-ou' });
  Object.assign(named.values.root_module.resources[4]!.values, { name: 'display-only-policy' });
  named.values.root_module.resources[5]!.values.target_id = 'display-only-ou';
  named.values.root_module.resources[5]!.values.policy_id = 'display-only-policy';
  assert.equal(importTerraformJSON(named).connections.length, 0);
  const fresh = organizationFixture();
  const unknownRoot = importTerraformJSON({
    format_version: '1.0',
    planned_values: fresh.values,
    resource_changes: [
      {
        address: fresh.values.root_module.resources[0]!.address,
        change: { after_unknown: { roots: true } },
      },
    ],
  });
  assert.equal(unknownRoot.resources.filter((r) => r.type === 'aws.organization-root').length, 0);
});

test('Organizationsの静的Root/OU/account/ポリシー直接参照を保持する', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'omnodi-organizations-'));
  try {
    await writeFile(
      path.join(temporary, 'main.tf'),
      `
resource "aws_organizations_organization" "main" {}
resource "aws_organizations_organizational_unit" "prod" {
 parent_id = aws_organizations_organization.main.roots[0].id
}
resource "aws_organizations_account" "prod" {
 parent_id = aws_organizations_organizational_unit.prod.id
 email = "EMAIL_SENTINEL"
}
resource "aws_organizations_policy" "scp" { type = "SERVICE_CONTROL_POLICY" }
resource "aws_organizations_policy_attachment" "prod" {
 policy_id = aws_organizations_policy.scp.id
 target_id = aws_organizations_account.prod.id
}
`,
    );
    const diagram = await importTerraformRepository({ repository: temporary });
    const by = (type: string) => diagram.resources.find((r) => r.type === type)!;
    assert.equal(by('aws.organizational-unit').parentId, by('aws.organization-root').id);
    assert.equal(by('aws.organization-account').parentId, by('aws.organizational-unit').id);
    assert.ok(
      diagram.connections.some(
        (e) =>
          e.source === by('aws.organization-policy-attachment').id &&
          e.target === by('aws.organization-account').id &&
          e.kind === 'association',
      ),
    );
    assert.ok(!JSON.stringify(diagram).includes('EMAIL_SENTINEL'));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test('明示されたOrganizationsアカウントID・AZ IDだけを取り込み、機密・未確定値を表示しない', () => {
  const resources = [
    {
      address: 'aws_organizations_account.known',
      type: 'aws_organizations_account',
      values: { id: '012345678901' },
    },
    {
      address: 'aws_organizations_account.secret',
      type: 'aws_organizations_account',
      values: { id: '111111111111' },
      sensitive_values: { id: true },
    },
    {
      address: 'aws_organizations_account.pending',
      type: 'aws_organizations_account',
      values: { id: '222222222222' },
    },
    {
      address: 'aws_subnet.known',
      type: 'aws_subnet',
      values: { availability_zone: 'ap-northeast-1a', availability_zone_id: 'apne1-az1' },
    },
    {
      address: 'aws_subnet.secret',
      type: 'aws_subnet',
      values: { availability_zone_id: 'apne1-az2' },
      sensitive_values: { availability_zone_id: true },
    },
    {
      address: 'aws_subnet.pending',
      type: 'aws_subnet',
      values: { availability_zone_id: 'apne1-az3' },
    },
  ];
  const d = importTerraformJSON({
    format_version: '1.0',
    planned_values: { root_module: { resources } },
    resource_changes: [
      { address: 'aws_organizations_account.pending', change: { after_unknown: { id: true } } },
      { address: 'aws_subnet.pending', change: { after_unknown: { availability_zone_id: true } } },
    ],
  });
  const attrs = (id: string) => d.resources.find((r) => r.provenance?.address === id)!.attributes;
  assert.equal(attrs('aws_organizations_account.known').account, '012345678901');
  assert.equal(attrs('aws_organizations_account.secret').account, undefined);
  assert.equal(attrs('aws_organizations_account.pending').account, undefined);
  assert.equal(attrs('aws_subnet.known').availability_zone_id, 'apne1-az1');
  assert.equal(attrs('aws_subnet.secret').availability_zone_id, undefined);
  assert.equal(attrs('aws_subnet.pending').availability_zone_id, undefined);
});

test('ECSのCPU・メモリ・実行方式・希望タスク数は安全な確定値だけを取り込む', () => {
  const resources = [
    {
      address: 'aws_ecs_task_definition.api',
      type: 'aws_ecs_task_definition',
      values: {
        cpu: '512',
        memory: '1024',
        requires_compatibilities: ['FARGATE'],
        container_definitions: 'SECRET_SENTINEL',
      },
    },
    {
      address: 'aws_ecs_service.api',
      type: 'aws_ecs_service',
      values: { launch_type: 'FARGATE', desired_count: 0 },
    },
  ];
  const state = importTerraformJSON({
    format_version: '1.0',
    values: { root_module: { resources } },
  });
  const definition = state.resources.find((r) => r.type === 'aws.ecs-task-definition')!;
  assert.equal(definition.attributes.cpu, 512);
  assert.equal(definition.attributes.memory, 1024);
  assert.deepEqual(definition.attributes.requiresCompatibilities, ['FARGATE']);
  const service = state.resources.find((r) => r.type === 'aws.ecs-service')!;
  assert.equal(service.attributes.launchType, 'FARGATE');
  assert.equal(service.attributes.desiredCount, 0);
  assert.ok(!JSON.stringify(state).includes('SECRET_SENTINEL'));
  const hidden = importTerraformJSON({
    format_version: '1.0',
    planned_values: { root_module: { resources } },
    resource_changes: [
      {
        address: resources[0]!.address,
        change: {
          after_sensitive: { cpu: true, requires_compatibilities: [true] },
          after_unknown: { memory: true },
        },
      },
      {
        address: resources[1]!.address,
        change: { after_sensitive: { launch_type: true }, after_unknown: { desired_count: true } },
      },
    ],
  });
  for (const resource of hidden.resources) {
    for (const key of ['cpu', 'memory', 'requiresCompatibilities', 'launchType', 'desiredCount'])
      assert.equal(resource.attributes[key], undefined);
  }
});

/** 架空の Terraform のフォルダーを作り、終わったら消す。 */
async function withFiles(
  files: Record<string, string>,
  run: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), 'omnodi-import-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
      await writeFile(path.join(directory, name), content);
    }
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
const messages = (d: Awaited<ReturnType<typeof importTerraformRepository>>, code: string) =>
  d.diagnostics.filter((item) => item.code === code).map((item) => item.message);

test('plan の complete が true のときだけ読み切れたとみなし、失敗した plan は拒否する', async () => {
  assert.deepEqual(importTerraformJSON(await fixture()).diagnostics, []);
  for (const [complete, expected] of [
    [false, /complete が false/],
    [undefined, /complete がない/],
    ['true', /complete がない/],
  ] as const) {
    const d = importTerraformJSON({ ...(await fixture()), complete });
    assert.equal(messages(d, 'TF_PLAN_INCOMPLETE').length, 1);
    assert.match(messages(d, 'TF_PLAN_INCOMPLETE')[0]!, expected);
    assert.equal(d.resources.length, 13);
  }
  const errored = { ...(await fixture()), errored: true };
  assert.throws(() => importTerraformJSON(errored), TerraformInputError);
  // state には complete がないため、plan の診断を出さない。
  const state = await importTerraformRepository({ repository, json: 'fixture-state.json' });
  assert.deepEqual(state.diagnostics, []);
});
test('0 要素で終わった取り込みを診断に残す', async () => {
  const plan = { format_version: '1.2', complete: true, planned_values: { root_module: {} } };
  for (const input of [plan, { format_version: '1.0', values: {} }])
    assert.equal(messages(importTerraformJSON(input), 'TF_EMPTY').length, 1);
  await withFiles({ 'README.md': '' }, async (directory) => {
    const d = await importTerraformRepository({ repository: directory });
    assert.equal(messages(d, 'TF_EMPTY').length, 1);
  });
});
test('読み飛ばした .tf.json と外部 module を、JSON の有無で書き分けて診断に残す', async () => {
  await withFiles(
    {
      'main.tf': 'module "orders" {\n  source = "example/orders/aws"\n}\n',
      'extra.tf.json': '{}',
      'plan.json': JSON.stringify(await fixture()),
    },
    async (directory) => {
      assert.deepEqual(
        messages(await importTerraformRepository({ repository: directory }), 'TF_SOURCE'),
        [
          'extra.tf.json は .tf.json のため読んでいません。',
          'module.orders は外部 module のため、中身を読んでいません。',
        ],
      );
      assert.deepEqual(
        messages(
          await importTerraformRepository({ repository: directory, json: 'plan.json' }),
          'TF_SOURCE',
        ),
        [
          'extra.tf.json は .tf.json のため、ソース位置を読んでいません。',
          '外部 module のソース位置は未解決です。',
        ],
      );
    },
  );
});
test('シンボリックリンクの .tf と .tf.json は読まず、診断に残す', async () => {
  await withFiles(
    {
      'outside/a.tf': 'resource "aws_vpc" "outside" {}\n',
      'repo/main.tf': 'resource "aws_vpc" "main" {}\n',
      'repo/plan.json': JSON.stringify(await fixture()),
    },
    async (directory) => {
      for (const name of ['link.tf', 'link.tf.json', 'memo.txt'])
        await symlink('../outside/a.tf', path.join(directory, 'repo', name));
      const target = path.join(directory, 'repo');
      const d = await importTerraformRepository({ repository: target });
      assert.deepEqual(
        d.resources.map((r) => r.provenance?.address),
        ['aws_vpc.main'],
      );
      assert.deepEqual(messages(d, 'TF_SOURCE'), [
        'link.tf はシンボリックリンクのため読んでいません。',
        'link.tf.json は .tf.json のため読んでいません。',
      ]);
      assert.deepEqual(
        messages(
          await importTerraformRepository({ repository: target, json: 'plan.json' }),
          'TF_SOURCE',
        ),
        [
          'link.tf はシンボリックリンクのため、ソース位置を読んでいません。',
          'link.tf.json は .tf.json のため、ソース位置を読んでいません。',
        ],
      );
    },
  );
});
test('読み切れない文字列だけを診断に残し、読める書き方は知らせない', async () => {
  const after = '\nresource "aws_s3_bucket" "after" {}\n';
  const unclosed = [
    'resource "aws_s3_bucket" "a" {\n  bucket = "x\n}',
    'resource "aws_s3_bucket" "a" {\n  bucket = "${var.x"\n}',
    'resource "aws_s3_bucket" "a" {\n  bucket = "${lower("x)}"\n}',
    // 正しい書き方だが読み切れない。閉じ忘れとは言い切らない。
    'resource "aws_s3_bucket" "a" {\n  bucket = "${lower(<<-EOT\n  閉じない " 引用符\n  EOT\n  )}"\n}',
  ];
  for (const source of unclosed)
    await withFiles({ 'main.tf': source + after }, async (directory) => {
      const found = messages(
        await importTerraformRepository({ repository: directory }),
        'TF_SOURCE',
      );
      assert.equal(found.length, 1, source);
      assert.match(found[0]!, /^main\.tf:2 から始まる文字列を読み切れない/);
    });
  const closed = [
    '"a \\" b"',
    '"$${not} %%{not}"',
    '"${lookup(var.m, "key", "}")}"',
    '"${join(",", [\n  "a", # "メモ\n  "b",\n])}"',
    '"${jsonencode({ a = { b = "${var.x}" } })}"',
    '"%{ if var.x }a%{ endif }"',
    '<<-EOT\n  閉じない " 引用符\n  EOT',
  ];
  for (const value of closed)
    await withFiles(
      { 'main.tf': `# " コメント\nlocals {\n  v = ${value}\n}${after}` },
      async (directory) => {
        const d = await importTerraformRepository({ repository: directory });
        assert.deepEqual(messages(d, 'TF_SOURCE'), [], value);
        assert.equal(d.resources.length, 1, value);
      },
    );
});
test('load_balancer_type で ALB・NLB・GWLB を分け、確かめられない値を ALB としない', async () => {
  const typeOf = (values: object, extra: object = {}) =>
    importTerraformJSON({
      format_version: '1.0',
      values: {
        root_module: {
          resources: [{ address: 'aws_lb.web', type: 'aws_lb', values, ...extra }],
        },
      },
    }).resources[0]!;
  assert.equal(typeOf({ load_balancer_type: 'application' }).type, 'aws.alb');
  assert.equal(typeOf({ load_balancer_type: 'network' }).type, 'aws.nlb');
  assert.equal(typeOf({ load_balancer_type: 'gateway' }).type, 'aws.gwlb');
  for (const unknown of [
    typeOf({}),
    typeOf({ load_balancer_type: null }),
    typeOf({ load_balancer_type: 'SENTINEL' }),
    typeOf({ load_balancer_type: 'network' }, { sensitive_values: { load_balancer_type: true } }),
  ]) {
    assert.equal(unknown.type, 'aws_lb');
    assert.ok(unknown.unresolved?.some((v) => v.startsWith('load_balancer_type が未確定')));
    assert.ok(!JSON.stringify(unknown).includes('SENTINEL'));
  }
  const input = await fixture();
  input.resource_changes.push({
    address: 'aws_lb.web',
    change: { after_unknown: { load_balancer_type: true } },
  });
  const planned = importTerraformJSON(input);
  assert.equal(
    planned.resources.find((r) => r.provenance?.address === 'aws_lb.web')?.type,
    'aws_lb',
  );
  await withFiles(
    {
      'main.tf': [
        'resource "aws_lb" "omitted" {}',
        'resource "aws_lb" "empty" {\n  load_balancer_type = null\n}',
        'resource "aws_alb" "nlb" {\n  load_balancer_type = "network"\n}',
        'resource "aws_lb" "variable" {\n  load_balancer_type = var.type\n}',
      ].join('\n'),
    },
    async (directory) => {
      const d = await importTerraformRepository({ repository: directory });
      assert.deepEqual(
        d.resources.map((r) => r.type),
        ['aws.alb', 'aws.alb', 'aws.nlb', 'aws_lb'],
      );
    },
  );
});
test('手元の絶対パスを取り込み結果に残さず、URL の repository は残す', async () => {
  await withFiles(
    {
      'env/main.tf': 'resource "aws_vpc" "main" {}\n',
      'plan.json': JSON.stringify(await fixture()),
    },
    async (directory) => {
      for (const json of [undefined, 'plan.json']) {
        const d = await importTerraformRepository({
          repository: directory,
          root: path.join(directory, 'env'),
          json,
        });
        assert.ok(!JSON.stringify(d).includes(path.basename(directory)));
        assert.equal(d.resources[0]?.provenance?.root, 'env');
      }
      const outside = await importTerraformRepository({
        repository: path.join(directory, 'env'),
        root: directory,
        json: path.join(directory, 'plan.json'),
      });
      assert.equal(outside.resources[0]?.provenance?.root, undefined);
    },
  );
  const repositoryOf = async (value: string) =>
    importTerraformJSON(await fixture(), { repository: value }).resources[0]?.provenance
      ?.repository;
  for (const value of ['/home/example/infra', 'C:\\example\\infra', '~/infra', 'file:///infra'])
    assert.equal(await repositoryOf(value), undefined, value);
  const rootOf = async (value: string) =>
    importTerraformJSON(await fixture(), { root: value }).resources.map((r) => r.provenance?.root);
  for (const value of ['/home/example/infra', 'C:\\example\\infra', '~/infra', 'file:///infra'])
    assert.ok(
      (await rootOf(value)).every((root) => root === undefined),
      value,
    );
  assert.ok(
    (await rootOf('environments/production')).every((r) => r === 'environments/production'),
  );
  const url = 'https://git.example.com/sample/infra';
  assert.equal(await repositoryOf(url), url);
});
test('CLI の import は診断を標準エラーと DSL のコメントに出し、入力の誤りだけを 1 にする', async () => {
  const { parseDSL } = await import('../src/core/parser.js');
  const plan = await fixture();
  await withFiles(
    {
      'plan.json': JSON.stringify({ ...plan, complete: false }),
      'errored.json': JSON.stringify({ ...plan, errored: true }),
      'complete.json': JSON.stringify(plan),
      'odd\n\u001bname.tf.json': '{}',
    },
    async (directory) => {
      const dsl = path.join(directory, 'out.infra');
      const out = path.join(directory, 'out.json');
      const run = (...args: string[]) =>
        spawnSync(
          process.execPath,
          [
            '--import',
            'tsx',
            'src/cli.ts',
            'import',
            directory,
            ...args,
            '--out',
            out,
            '--dsl',
            dsl,
          ],
          { encoding: 'utf8' },
        );
      const incomplete = run('--json', 'plan.json');
      assert.equal(incomplete.status, 0);
      assert.match(incomplete.stderr, /TF_PLAN_INCOMPLETE/);
      assert.match(incomplete.stderr, /odd {2}name\.tf\.json/);
      assert.ok(!incomplete.stderr.includes('\u001b'));
      assert.match(await readFile(out, 'utf8'), /TF_PLAN_INCOMPLETE/);
      const source = await readFile(dsl, 'utf8');
      assert.match(source, /^# 取り込みの診断 \[TF_SOURCE\] odd {2}name\.tf\.json/);
      assert.match(source, /^# 取り込みの診断 \[TF_PLAN_INCOMPLETE\]/m);
      assert.deepEqual(parseDSL(source).diagnostics, []);
      await rm(dsl);
      for (const args of [
        ['--json', 'errored.json'],
        ['--root', 'missing'],
        ['--root', 'plan.json'],
        ['--json', 'complete.json', '--root', 'missing'],
      ]) {
        const failed = run(...args);
        assert.equal(failed.status, 1, args.join(' '));
        assert.match(failed.stderr, /errored が true|フォルダーが見つかりません/);
        assert.ok(!failed.stderr.includes(directory));
        await assert.rejects(readFile(dsl));
      }
    },
  );
});
