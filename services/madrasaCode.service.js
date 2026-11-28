const MADRASA_CODE_PREFIX = "MSM";
const MADRASA_CODE_PAD_LENGTH = 4;
const COUNTER_DOC_ID = "madrasa_code";

const formatMadrasaCode = (seq) =>
  `${MADRASA_CODE_PREFIX}${String(seq).padStart(MADRASA_CODE_PAD_LENGTH, "0")}`;

const parseMadrasaCodeNumber = (code) => {
  if (typeof code !== "string") return 0;
  const match = code.trim().match(/^MSM(\d+)$/i);
  return match ? parseInt(match[1], 10) : 0;
};

const missingCodeFilter = {
  $or: [
    { madrasa_code: { $exists: false } },
    { madrasa_code: null },
    { madrasa_code: "" }
  ]
};

/**
 * Ensures the atomic counter in `counters` is at least as high as any
 * existing `madrasa_code` currently stored in `madrasas`.
 */
const ensureCounterSynced = async (db) => {
  const codedMadrasas = await db
    .collection("madrasas")
    .find(
      { madrasa_code: { $type: "string", $ne: "" } },
      { projection: { madrasa_code: 1 } }
    )
    .toArray();

  let maxSeq = 0;
  for (const doc of codedMadrasas) {
    const num = parseMadrasaCodeNumber(doc.madrasa_code);
    if (num > maxSeq) maxSeq = num;
  }

  await db.collection("counters").updateOne(
    { _id: COUNTER_DOC_ID },
    { $max: { seq: maxSeq } },
    { upsert: true }
  );
};

/**
 * Generates the next unique sequential madrasa code (e.g., MSM0001, MSM0002).
 * Uses an atomic counter and double-checks against existing documents.
 */
const getNextMadrasaCode = async (db) => {
  const existingCounter = await db
    .collection("counters")
    .findOne({ _id: COUNTER_DOC_ID });

  if (!existingCounter) {
    await ensureCounterSynced(db);
  }

  while (true) {
    const result = await db.collection("counters").findOneAndUpdate(
      { _id: COUNTER_DOC_ID },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: "after" }
    );
    const counterDoc = result?.value || result;
    const seq = counterDoc?.seq || 1;
    const candidate = formatMadrasaCode(seq);

    const collision = await db
      .collection("madrasas")
      .findOne({ madrasa_code: candidate }, { projection: { _id: 1 } });

    if (!collision) {
      return candidate;
    }
  }
};

/**
 * Backfills `madrasa_code` for any existing madrasas that were created before
 * unique madrasa codes were introduced, preserving creation order.
 */
const ensureAllMadrasaCodes = async (db) => {
  const missingList = await db
    .collection("madrasas")
    .find(missingCodeFilter, { projection: { _id: 1 } })
    .sort({ created_at: 1, _id: 1 })
    .toArray();

  if (missingList.length === 0) return;

  await ensureCounterSynced(db);

  for (const madrasa of missingList) {
    const code = await getNextMadrasaCode(db);
    await db.collection("madrasas").updateOne(
      { _id: madrasa._id, ...missingCodeFilter },
      { $set: { madrasa_code: code } }
    );
  }
};

/**
 * Ensures a single madrasa document has a `madrasa_code`, assigning one if missing.
 */
const ensureSingleMadrasaCode = async (db, madrasa) => {
  if (!madrasa) return madrasa;
  if (madrasa.madrasa_code) return madrasa;

  await ensureAllMadrasaCodes(db);
  const refreshed = await db.collection("madrasas").findOne({ _id: madrasa._id });
  return refreshed || madrasa;
};

module.exports = {
  formatMadrasaCode,
  parseMadrasaCodeNumber,
  getNextMadrasaCode,
  ensureAllMadrasaCodes,
  ensureSingleMadrasaCode
};
