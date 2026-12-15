/**
 * selftest.mjs — Node에서 같은 점검을 돌립니다.
 *
 *   node scripts/selftest.mjs
 *
 * 브라우저 없이 도는 검사라서, DOM을 만지는 UI 코드는 여기서 검사하지 않습니다.
 * (UI는 tests/index.html 을 브라우저로 열어 확인합니다.)
 */

import { runSelftest } from "../tests/selftest.js";

const { results, passed, failed } = await runSelftest();

for (const item of results) {
  if (item.type === "group") {
    console.log(`\n${item.name}`);
  } else if (item.type === "pass") {
    console.log(`  ✓ ${item.name}`);
  } else {
    console.log(`  ✗ ${item.name}\n    ${item.message}`);
  }
}

console.log(`\n결과: ${passed}개 통과, ${failed}개 실패`);
process.exit(failed ? 1 : 0);
