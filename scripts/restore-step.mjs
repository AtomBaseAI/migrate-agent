// Restore the step deleted during the F4 renumbering test and clean up
// test artifacts (download buttons demo, explanationHidden revert, disable
// the QA endpoint). Run with: node scripts/restore-step.mjs
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const MODULE_ID = "cmsbor3mp0028kv0471fmk8uv";

// Content captured from the admin editor snapshot before deletion.
const RESTORED_BLOCKS = [
  {
    type: "description",
    id: "re-desc-1",
    html:
      "<p><strong>DESTRUCTIVE DEMO</strong> — The update below intentionally overwrites IP addresses. Run it only after creating <code>LOGS_ENHANCED_BU</code>, then immediately restore.</p><p><strong>CHECKPOINT</strong> — The destructive test has been repaired. Expected: <code>INVALID_IPS = 0</code>.</p>",
  },
  {
    type: "snippet",
    id: "re-snip-1",
    lang: "sql",
    code: `MERGE INTO AGS_GAME_AUDIENCE.ENHANCED.LOGS_ENHANCED e
USING AGS_GAME_AUDIENCE.RAW.LOGS r
ON r.user_login = e.gamer_name
AND r.datetime_iso8601 = e.game_event_utc
AND r.user_event = e.game_event_name
WHEN MATCHED THEN UPDATE SET ip_address = 'Hey, I updated matching rows!';`,
  },
  {
    type: "snippet",
    id: "re-snip-2",
    lang: "sql",
    title: "Restore immediately from the clone",
    code: `CREATE OR REPLACE TABLE AGS_GAME_AUDIENCE.ENHANCED.LOGS_ENHANCED
CLONE AGS_GAME_AUDIENCE.ENHANCED.LOGS_ENHANCED_BU;

SELECT COUNT(*) AS invalid_ips
FROM AGS_GAME_AUDIENCE.ENHANCED.LOGS_ENHANCED
WHERE ip_address ILIKE 'Hey,%';`,
  },
];

async function main() {
  // 1) Revert the explanationHidden test flag.
  await db.module.update({
    where: { id: MODULE_ID },
    data: { explanationHidden: false },
  });
  console.log("explanationHidden reverted to false");

  // 2) Recreate the deleted step (highest order first so nothing collides).
  const restored = await db.step.create({
    data: {
      moduleId: MODULE_ID,
      title: "Test MERGE Matching Logic",
      blocks: JSON.stringify(RESTORED_BLOCKS),
      // legacy fields kept in sync (same rule as the editor's syncLegacyFromBlocks)
      description: RESTORED_BLOCKS[0].html,
      code: RESTORED_BLOCKS[1].code,
      codeLang: "sql",
      snippets: JSON.stringify([
        { id: RESTORED_BLOCKS[1].id, lang: "sql", code: RESTORED_BLOCKS[1].code },
        { id: RESTORED_BLOCKS[2].id, lang: "sql", code: RESTORED_BLOCKS[2].code, title: RESTORED_BLOCKS[2].title },
      ]),
      order: 99,
    },
  });

  // 3) Renumber: put the restored step back at index 2, shift the rest.
  const steps = await db.step.findMany({
    where: { moduleId: MODULE_ID },
    orderBy: { order: "asc" },
  });
  const filtered = steps.filter((s) => s.id !== restored.id);
  const ordered = [...filtered.slice(0, 2), restored, ...filtered.slice(2)];
  for (let i = 0; i < ordered.length; i++) {
    await db.step.update({ where: { id: ordered[i].id }, data: { order: i } });
  }
  console.log(
    "restored step at index 2; final order:",
    ordered.map((s, i) => `${i}:${s.title.slice(0, 30)}`).join(" | ")
  );

  // 4) Remove the two test download buttons from the real module.
  await db.module.update({
    where: { id: MODULE_ID },
    data: { downloadButtons: null },
  });
  console.log("test download buttons removed");

  // 5) Disable the QA endpoint created during the smoke test (harmless link).
  const ep = await db.endpointAccess.findFirst();
  if (ep) {
    await db.endpointAccess.update({
      where: { id: ep.id },
      data: { active: false },
    });
    console.log("QA endpoint disabled:", ep.token);
  }

  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
