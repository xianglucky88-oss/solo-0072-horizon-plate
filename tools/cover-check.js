// 一次跑齐覆盖规划的纯计算测试与端到端 CLI 测试。
import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url));
const files=[join(here,'cover','cover-test.js'),join(here,'cover','cover-e2e-test.js')];
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit'});
process.exit(result.status??1);
