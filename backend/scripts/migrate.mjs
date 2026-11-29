/**
 * db/schema.sql을 Aurora에 실행합니다 (RDS Data API). 여러 번 실행해도 안전합니다.
 *
 *   DB_CLUSTER_ARN=... DB_SECRET_ARN=... DB_NAME=easydoc npm run db:migrate
 *
 * Aurora가 일시정지 중이면 깨어날 때까지(최대 1분) 기다렸다 다시 시도합니다.
 */
import { readFileSync } from 'node:fs';
import { ExecuteStatementCommand, RDSDataClient } from '@aws-sdk/client-rds-data';

const { DB_CLUSTER_ARN, DB_SECRET_ARN, DB_NAME = 'easydoc' } = process.env;
if (!DB_CLUSTER_ARN || !DB_SECRET_ARN) {
  console.error('DB_CLUSTER_ARN과 DB_SECRET_ARN 환경 변수가 필요합니다 (docs/aws-console-guide.md 2단계)');
  process.exit(1);
}

// 주석을 지우고 ;로 나눕니다. schema.sql에는 함수 본문처럼 ;가 안에 들어가는 문장을 두지 않습니다.
const statements = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')
  .split('\n')
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n')
  .split(';')
  .map((statement) => statement.trim())
  .filter(Boolean);

const client = new RDSDataClient({});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const sql of statements) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await client.send(
        new ExecuteStatementCommand({ resourceArn: DB_CLUSTER_ARN, secretArn: DB_SECRET_ARN, database: DB_NAME, sql }),
      );
      console.log('✓', sql.split('\n')[0]);
      break;
    } catch (error) {
      if (error.name === 'DatabaseResumingException' && attempt < 20) {
        if (attempt === 0) console.log('… Aurora가 깨어나는 중이에요. 잠시 기다립니다');
        await sleep(3000);
        continue;
      }
      console.error('✗', sql.split('\n')[0], '\n ', error.name, error.message);
      process.exit(1);
    }
  }
}
console.log(`완료: 문장 ${statements.length}개`);
