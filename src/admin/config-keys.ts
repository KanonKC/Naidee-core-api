import { z } from "zod";

/**
 * The settings an admin may edit. Everything except the `core-api` keys mirrors
 * `Keys` in Ingestion-Service's internal/config/overrides.go; a key missing
 * there is ignored by the service, so keep the two lists the same. Bootstrap
 * values (DATABASE_URL, PORT, ADMIN_API_KEY, CONFIG_ENCRYPTION_KEY, ...) stay
 * env only.
 *
 * The descriptions are shown to the admin as they are, so they live next to the
 * key: whoever changes what a setting does can see the text that explains it.
 */
export type ConfigGroup = "feature" | "map" | "instagram" | "filter" | "llm" | "batch" | "geocode" | "transit" | "storage" | "schedule" | "alert" | "system";
export type ConfigType = "text" | "number" | "duration" | "cron" | "url" | "boolean" | "select";
export type ConfigOwner = "ingestion" | "core-api";

export interface ConfigUsage {
    service: "Ingestion-Service" | "Core-API" | "Frontend";
    /** Pipeline stage or feature that reads the value. */
    stage: string;
    file: string;
}

export interface ConfigKey {
    key: string;
    group: ConfigGroup;
    /** The service that reads the value. */
    owner: ConfigOwner;
    secret: boolean;
    label: string;
    description: string;
    /** Something to know before changing it. */
    note?: string;
    used_in: ConfigUsage[];
    type: ConfigType;
    options?: string[];
    unit?: string;
    /** "live" applies without a restart, "restart" at the service's next boot. */
    apply: "live" | "restart";
    /** An empty value is a valid choice, not a missing one. */
    allow_empty: boolean;
    schema: z.ZodType<string>;
}

export const CONFIG_GROUPS: { id: ConfigGroup; label: string; description: string }[] = [
    { id: "instagram", label: "Instagram", description: "ขั้น Ingest: ดึงโพสต์จาก Instagram Graph API" },
    { id: "filter", label: "Filter", description: "ขั้น Filter: คัดว่าโพสต์ไหนเป็นงาน event ก่อนส่งไปสกัดข้อมูล" },
    { id: "llm", label: "Process (Claude)", description: "ขั้น Process: ให้ Claude สกัดข้อมูล event จากโพสต์" },
    { id: "batch", label: "Batch polling", description: "การรอผล Message Batches ของ Claude ใช้ร่วมกันทั้ง Filter และ Process" },
    { id: "geocode", label: "Geocode", description: "ขั้น Process: แปลงชื่อสถานที่เป็นพิกัดบนแผนที่" },
    { id: "transit", label: "BTS / MRT", description: "จับคู่สถานที่กับสถานีรถไฟฟ้าใกล้เคียง ทำท้ายรอบ Process" },
    { id: "storage", label: "ที่เก็บรูป", description: "ท้ายรอบ Process: คัดลอกรูปของโพสต์มาเก็บเอง เพราะลิงก์รูปจาก Instagram หมดอายุในไม่กี่วัน" },
    { id: "feature", label: "ฟีเจอร์", description: "เปิดหรือปิดฟีเจอร์บนหน้าเว็บสำหรับผู้ใช้ทุกคน" },
    { id: "map", label: "แผนที่", description: "การแสดงผลแผนที่บนหน้าเว็บ" },
    { id: "schedule", label: "ตารางเวลา", description: "รอบเวลาที่แต่ละขั้นทำงานเอง (เวลาไทย)" },
    { id: "alert", label: "แจ้งเตือน", description: "ช่องทางแจ้งเมื่อ pipeline มีปัญหา" },
    { id: "system", label: "ระบบ", description: "การเก็บ log และการอ่าน config" }
];

const nonEmpty = z.string().trim().min(1, "must not be empty").max(4096);
const wholeNumber = (min: number, max: number) =>
    z.string().trim().regex(/^\d+$/, "must be a whole number").refine((v) => Number(v) >= min && Number(v) <= max, `must be between ${min} and ${max}`);
const positiveInt = (max = 1_000_000) => wholeNumber(1, max);
const duration = z
    .string()
    .trim()
    .regex(/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/, "must be a duration like 30s, 5m or 2h");
const UNIT_SECONDS: Record<string, number> = { ns: 1e-9, us: 1e-6, "µs": 1e-6, ms: 1e-3, s: 1, m: 60, h: 3600 };
function seconds(value: string): number {
    return [...value.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)].reduce((sum, [, n, unit]) => sum + Number(n) * UNIT_SECONDS[unit], 0);
}
const durationIn = (min: string, max: string) =>
    duration.refine((v) => seconds(v) >= seconds(min) && seconds(v) <= seconds(max), `must be between ${min} and ${max}`);
const cron = z
    .string()
    .trim()
    .refine((v) => v.split(/\s+/).length === 5 || /^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(v), "must be a 5-field cron expression like */20 * * * *");
const url = z.string().trim().url("must be a URL").regex(/^https?:\/\//i, "must start with http:// or https://");
const model = z.string().trim().regex(/^[a-z0-9][a-z0-9.\-]{2,100}$/, "must be a model id like claude-haiku-4-5");
const boolean = z.string().trim().toLowerCase().refine((v) => v === "true" || v === "false", "must be true or false");
const probability = z
    .string()
    .trim()
    .regex(/^0?\.\d+$/, "must be a decimal like 0.5")
    .refine((v) => Number(v) > 0 && Number(v) < 1, "must be between 0 and 1 (exclusive)");

const inIngestion = (stage: string, file: string): ConfigUsage => ({ service: "Ingestion-Service", stage, file: `internal/${file}` });
const inCore = (stage: string, file: string): ConfigUsage => ({ service: "Core-API", stage, file: `src/${file}` });

const inFrontend = (stage: string, file: string): ConfigUsage => ({ service: "Frontend", stage, file: `src/${file}` });

const FILTER_JEV_ONLY = "มีผลเฉพาะเมื่อ FILTER_PROVIDER เป็น jev";
const NEW_VENUES_ONLY = "มีผลกับสถานที่ที่ถูกจับคู่หลังจากนี้ ถ้าอยากให้สถานที่เดิมใช้ค่าใหม่ด้วย ให้กดคำนวณเวลาเดินใหม่ในหน้า Dashboard";
const NEXT_BOOT = "อ่านครั้งเดียวตอน service เริ่มทำงาน จึงมีผลเมื่อ restart หรือ deploy ครั้งถัดไป";

type Entry = Pick<ConfigKey, "key" | "label" | "description" | "used_in" | "schema"> & Partial<Omit<ConfigKey, "group">>;

function group(id: ConfigGroup, entries: Entry[]): ConfigKey[] {
    return entries.map((entry) => ({ group: id, owner: "ingestion", secret: false, type: "text", apply: "live", allow_empty: false, ...entry }));
}

export const CONFIG_KEYS: ConfigKey[] = [
    ...group("instagram", [
        {
            key: "IG_ACCESS_TOKEN",
            label: "Instagram access token",
            secret: true,
            description: "Token แบบ long-lived ที่ใช้เรียก Instagram Graph API ทุกครั้งที่ดึงโพสต์",
            note: "มีอายุ 60 วัน ต้องเปลี่ยนก่อนหมดอายุ ถ้า token ใช้ไม่ได้ จะดึงโพสต์ใหม่ไม่ได้จนกว่าจะเปลี่ยน แต่ส่วนอื่นยังทำงานต่อ ออก token ใหม่ได้ที่หน้า IG Token",
            used_in: [inIngestion("Ingest", "providers/instagram/instagram.go"), inIngestion("ตรวจสถานะ token", "providers/instagram/tokenstatus.go")],
            schema: nonEmpty
        },
        {
            key: "IG_USER_ID",
            label: "IG Business account id",
            description: "เลข id ของบัญชี IG Business ของเราเอง ใช้เป็นบัญชีตั้งต้นในการค้นโพสต์ของบัญชีอื่น (Business Discovery)",
            note: "ต้องเป็นบัญชีเดียวกับที่ออก IG_ACCESS_TOKEN",
            used_in: [inIngestion("Ingest", "providers/instagram/instagram.go")],
            schema: z.string().trim().regex(/^\d+$/, "must be numeric")
        },
        {
            key: "IG_API_VERSION",
            label: "Graph API version",
            description: "เวอร์ชันของ Graph API ที่เรียก ระบุตายตัวเพื่อไม่ให้พฤติกรรมเปลี่ยนเองเมื่อ Meta ออกเวอร์ชันใหม่",
            used_in: [inIngestion("Ingest", "providers/instagram/instagram.go")],
            schema: z.string().trim().regex(/^v\d+\.\d+$/, "must look like v25.0")
        },
        {
            key: "IG_MEDIA_LIMIT",
            label: "จำนวนโพสต์ล่าสุดต่อบัญชี",
            type: "number",
            unit: "โพสต์",
            description: "แต่ละรอบ Ingest จะดึงโพสต์ล่าสุดของแต่ละบัญชีกี่โพสต์",
            note: "ช่องจำนวนในปุ่มรันที่หน้า Dashboard ใช้แทนค่านี้ได้เฉพาะรอบนั้น",
            used_in: [inIngestion("Ingest", "services/ingestion/ingestion.service.go")],
            schema: positiveInt(100)
        },
        {
            key: "IG_PROFILE_BATCH_SIZE",
            owner: "core-api",
            label: "จำนวนเพจต่อรอบตอนอัปเดตชื่อและรูป",
            type: "number",
            unit: "เพจ",
            description: "ปุ่มอัปเดตชื่อและรูปทุกเพจในหน้า IG Sources จะถาม Instagram พร้อมกันทีละกี่เพจ เสร็จรอบหนึ่งแล้วจึงเริ่มรอบถัดไป",
            note: "ตั้งได้ 1 ถึง 50 ค่ามากเสร็จเร็วขึ้น แต่ใช้งานเซิร์ฟเวอร์พร้อมกันมากขึ้น ถ้าเปิดหน้า IG Sources ค้างไว้ ให้รีเฟรชก่อนกดปุ่ม",
            used_in: [inFrontend("หน้า IG Sources", "components/admin/ig-sources/ig-sources-view.tsx")],
            schema: positiveInt(50)
        },
        {
            key: "META_APP_ID",
            owner: "core-api",
            label: "Meta App ID",
            description: "เลข id ของ app ใน Meta for Developers ใช้ตอนแลก token เป็นแบบ 60 วันในหน้า IG Token",
            note: "ต้องเป็น app เดียวกับที่เลือกใน Graph API Explorer ตอนออก token",
            used_in: [inCore("หน้า IG Token", "services/ig-token.service.ts")],
            schema: z.string().trim().regex(/^\d+$/, "must be numeric")
        },
        {
            key: "META_APP_SECRET",
            owner: "core-api",
            label: "Meta App Secret",
            secret: true,
            description: "App secret ของ app เดียวกัน อยู่ที่ App settings > Basic ใน Meta for Developers",
            note: "ถ้า reset secret ใน Meta ต้องมาเปลี่ยนที่นี่ด้วย",
            used_in: [inCore("หน้า IG Token", "services/ig-token.service.ts")],
            schema: nonEmpty
        }
    ]),

    ...group("filter", [
        {
            key: "FILTER_PROVIDER",
            label: "ผู้ตัดสินในขั้น Filter",
            type: "select",
            options: ["claude", "jev"],
            description: "เลือกว่าให้ใครตัดสินว่าโพสต์เป็นงาน event หรือไม่: claude (Message Batches) หรือ jev (TypeSafe)",
            note: "ต้องมี TYPESAFE_API_KEY ก่อนจึงเปลี่ยนเป็น jev ได้ มีผลตั้งแต่รอบ Filter ถัดไป รอบที่กำลังรันจะจบด้วยตัวเดิม",
            used_in: [inIngestion("Filter", "providers/filterswitch/filterswitch.go")],
            schema: z.string().trim().toLowerCase().refine((v) => v === "claude" || v === "jev", "must be claude or jev")
        },
        {
            key: "FILTER_LLM_MODEL",
            label: "Claude model ของ Filter",
            description: "Claude model ที่ใช้ตัดสินว่าโพสต์เป็นงาน event แยกจาก LLM_MODEL เพราะตอบแค่ใช่หรือไม่ จึงใช้ model เล็กได้",
            note: "มีผลเฉพาะเมื่อ FILTER_PROVIDER เป็น claude",
            used_in: [inIngestion("Filter", "providers/claude/filter.go")],
            schema: model
        },
        {
            key: "FILTER_LLM_MAX_TOKENS",
            label: "Max tokens ต่อคำตอบของ Filter",
            type: "number",
            unit: "tokens",
            description: "เพดานความยาวคำตอบต่อโพสต์ คำตอบจริงสั้นมาก จึงตั้งไว้ต่ำเพื่อคุมค่าใช้จ่าย",
            note: "มีผลเฉพาะเมื่อ FILTER_PROVIDER เป็น claude",
            used_in: [inIngestion("Filter", "providers/claude/filter.go")],
            schema: positiveInt(64_000)
        },
        {
            key: "FILTER_POST_LIMIT",
            label: "จำนวนโพสต์ต่อรอบ Filter",
            type: "number",
            unit: "โพสต์",
            description: "หนึ่งรอบ Filter ส่งโพสต์ที่ยังไม่ถูกคัดไปตัดสินได้มากสุดกี่โพสต์ ที่เหลือรอรอบถัดไป",
            used_in: [inIngestion("Filter", "services/filter/filter.service.go")],
            schema: positiveInt(100_000)
        },
        {
            key: "TYPESAFE_API_KEY",
            label: "TypeSafe API key",
            secret: true,
            description: "API key ของ TypeSafe สำหรับเรียก model Jev",
            note: FILTER_JEV_ONLY,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/client.go")],
            schema: nonEmpty
        },
        {
            key: "TYPESAFE_BASE_URL",
            label: "TypeSafe base URL",
            type: "url",
            description: "ที่อยู่ API ของ TypeSafe เปลี่ยนเป็น https://api.us.typesafe.ai ถ้าต้องการให้ประมวลผลในสหรัฐฯ เท่านั้น (ราคา 1.1 เท่า)",
            note: FILTER_JEV_ONLY,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/client.go")],
            schema: url
        },
        {
            key: "FILTER_JEV_MODEL",
            label: "Jev model",
            description: "เวอร์ชันของ Jev ที่ใช้ตัดสิน ควรระบุเลขเวอร์ชัน ไม่ใช้ jev-latest เพราะผลการคัดอาจเปลี่ยนเองโดยไม่รู้ตัว",
            note: FILTER_JEV_ONLY,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/filter.go")],
            schema: model
        },
        {
            key: "FILTER_JEV_THRESHOLD",
            label: "เกณฑ์ความมั่นใจของ Jev",
            type: "number",
            description: "ความน่าจะเป็นขั้นต่ำ (0 ถึง 1) ที่จะนับว่าโพสต์เป็นงาน event ค่าต่ำปล่อยผ่านมากขึ้น ค่าสูงคัดเข้มขึ้น",
            note: `${FILTER_JEV_ONLY} ควรเผื่อไปทางต่ำ เพราะขั้น Process ตรวจซ้ำอยู่แล้ว แต่โพสต์ที่ถูกคัดทิ้งจะหายไปเลย`,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/filter.go")],
            schema: probability
        },
        {
            key: "FILTER_JEV_CONCURRENCY",
            label: "จำนวน request พร้อมกันของ Jev",
            type: "number",
            unit: "requests",
            description: "ส่งโพสต์ไปให้ Jev พร้อมกันกี่ request เพราะ TypeSafe ไม่มี batch ค่านี้จึงกำหนดว่ารอบหนึ่งใช้เวลานานแค่ไหน",
            note: `${FILTER_JEV_ONLY} ถ้าสูงเกินไปอาจติด rate limit`,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/filter.go")],
            schema: positiveInt(100)
        },
        {
            key: "FILTER_JEV_REQUEST_TIMEOUT",
            label: "Timeout ต่อ request ของ Jev",
            type: "duration",
            description: "รอคำตอบจาก Jev นานสุดเท่าไรต่อหนึ่ง request (ไม่รวมการลองใหม่)",
            note: FILTER_JEV_ONLY,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/filter.go")],
            schema: durationIn("1s", "10m")
        },
        {
            key: "FILTER_JEV_MAX_RETRIES",
            label: "จำนวนครั้งที่ลองใหม่ของ Jev",
            type: "number",
            unit: "ครั้ง",
            description: "ลองใหม่กี่ครั้งเมื่อ Jev ตอบว่าติด rate limit หรือ server มีปัญหา ถ้ายังไม่ได้ โพสต์นั้นจะรอรอบถัดไป",
            note: FILTER_JEV_ONLY,
            used_in: [inIngestion("Filter (jev)", "providers/typesafe/client.go")],
            schema: wholeNumber(0, 10)
        }
    ]),

    ...group("llm", [
        {
            key: "ANTHROPIC_API_KEY",
            label: "Anthropic API key",
            secret: true,
            description: "API key ของ Claude ใช้ในขั้น Process ทุกครั้ง และในขั้น Filter เมื่อ FILTER_PROVIDER เป็น claude",
            note: "ถ้าเปลี่ยนไปใช้ key ของ workspace อื่นระหว่างที่มีรอบกำลังรอผล รอบนั้นจะอ่านผลไม่ได้",
            used_in: [inIngestion("Process", "providers/claude/claude.go"), inIngestion("Filter (claude)", "providers/claude/filter.go")],
            schema: nonEmpty
        },
        {
            key: "LLM_MODEL",
            label: "Claude model ของ Process",
            description: "Claude model ที่อ่านแคปชันแล้วสกัดชื่องาน วันเวลา สถานที่ ราคา และหมวดหมู่",
            note: "model ใหญ่ขึ้นแม่นขึ้นแต่แพงขึ้นตามจำนวนโพสต์",
            used_in: [inIngestion("Process", "providers/claude/claude.go")],
            schema: model
        },
        {
            key: "LLM_MAX_TOKENS",
            label: "Max tokens ต่อคำตอบของ Process",
            type: "number",
            unit: "tokens",
            description: "เพดานความยาวคำตอบต่อโพสต์ กันค่าใช้จ่ายบาน",
            note: "ถ้าต่ำเกินไปคำตอบจะถูกตัดกลางทางและอ่านไม่ได้ (parse_failed)",
            used_in: [inIngestion("Process", "providers/claude/claude.go")],
            schema: positiveInt(64_000)
        },
        {
            key: "LLM_POST_LIMIT",
            label: "จำนวนโพสต์ต่อรอบ Process",
            type: "number",
            unit: "โพสต์",
            description: "หนึ่งรอบ Process ส่งโพสต์ไปสกัดข้อมูลได้มากสุดกี่โพสต์ ที่เหลือรอรอบถัดไป",
            used_in: [inIngestion("Process", "services/processing/processing.service.go")],
            schema: positiveInt(100_000)
        }
    ]),

    ...group("batch", [
        {
            key: "BATCH_POLL_INTERVAL",
            label: "ความถี่ในการเช็คผล batch",
            type: "duration",
            description: "ส่ง batch ให้ Claude แล้ว กลับไปถามว่าเสร็จหรือยังทุกกี่วินาที",
            used_in: [inIngestion("Filter", "services/filter/filter.service.go"), inIngestion("Process", "services/processing/processing.service.go")],
            schema: durationIn("1s", "1h")
        },
        {
            key: "BATCH_POLL_TIMEOUT",
            label: "เวลารอผล batch สูงสุด",
            type: "duration",
            description: "รอ batch นานสุดเท่าไรก่อนนับว่ารอบนั้นล้มเหลว โพสต์ในรอบนั้นจะถูกส่งใหม่ในรอบถัดไป",
            note: "ต้องมากกว่า BATCH_POLL_INTERVAL และถ้าสั้นเกินไปจะเสียค่า batch ซ้ำ",
            used_in: [inIngestion("Filter", "services/filter/filter.service.go"), inIngestion("Process", "services/processing/processing.service.go")],
            schema: duration
        }
    ]),

    ...group("geocode", [
        {
            key: "GEOCODE_BASE_URL",
            label: "Nominatim base URL",
            type: "url",
            description: "ที่อยู่ของ Nominatim (OpenStreetMap) ที่ใช้ค้นพิกัดของสถานที่ใหม่",
            used_in: [inIngestion("Process", "providers/geocode/geocode.go")],
            schema: url
        },
        {
            key: "GEOCODE_USER_AGENT",
            label: "User-Agent สำหรับ OpenStreetMap",
            description: "ชื่อที่ใช้แนะนำตัวกับ Nominatim และ Overpass ควรมีอีเมลหรือช่องทางติดต่อจริง",
            note: "Nominatim บล็อก client ที่ไม่ระบุตัวตน",
            used_in: [inIngestion("Process (geocode)", "providers/geocode/geocode.go"), inIngestion("ดึงรายชื่อสถานี", "providers/overpass/overpass.go")],
            schema: nonEmpty
        },
        {
            key: "GEOCODE_MIN_INTERVAL",
            label: "ระยะห่างระหว่างการค้นพิกัด",
            type: "duration",
            description: "เว้นอย่างน้อยเท่าไรระหว่างการค้นแต่ละครั้ง",
            note: "Nominatim สาธารณะจำกัด 1 ครั้งต่อวินาที ตั้งต่ำกว่า 1s ได้เฉพาะเมื่อใช้ server ของเราเอง",
            used_in: [inIngestion("Process", "providers/geocode/geocode.go")],
            schema: duration
        },
        {
            key: "VENUE_DEFAULT_RADIUS_M",
            label: "รัศมีเริ่มต้นของสถานที่",
            type: "number",
            unit: "เมตร",
            description: "พิกัดใหม่ที่อยู่ห่างจากสถานที่เดิมไม่เกินระยะนี้จะนับเป็นสถานที่เดียวกัน ใช้กับสถานที่ที่ไม่ได้ตั้งรัศมีเองในหน้า Venues",
            note: "ตั้งได้ 0 ถึง 500 แนะนำไม่ให้ถึง 15 เพราะมีสถานที่คนละแห่งที่อยู่ห่างกันแค่นั้น มีผลกับโพสต์ที่ประมวลผลหลังจากนี้ ไม่รวมสถานที่เดิมย้อนหลัง",
            used_in: [inIngestion("Process", "services/processing/venue.go"), inCore("หน้า Venues และสคริปต์รวมสถานที่", "services/venues.service.ts")],
            schema: wholeNumber(0, 500)
        }
    ]),

    ...group("transit", [
        {
            key: "NEAR_TRANSIT_WALK_MIN",
            owner: "core-api",
            label: "ระยะเดินที่นับว่าใกล้ BTS / MRT",
            type: "number",
            unit: "นาที",
            description: "สถานที่ที่เดินถึงสถานีภายในกี่นาทีจะถือว่าใกล้รถไฟฟ้า ใช้กับตัวกรองใกล้ BTS/MRT บนหน้าเว็บ",
            note: "ไม่ควรเกิน TRANSIT_MAX_WALK_MIN เพราะสถานีที่ไกลกว่านั้นไม่ได้ถูกเก็บไว้",
            used_in: [inCore("ตัวกรองใกล้ BTS/MRT", "repositories/events.repository.ts"), inCore("ข้อมูลสถานที่ใน event", "services/events.service.ts")],
            schema: positiveInt(120)
        },
        {
            key: "TRANSIT_MAX_WALK_MIN",
            label: "ระยะเดินไกลสุดที่เก็บ",
            type: "number",
            unit: "นาที",
            description: "สถานีที่เดินไกลกว่านี้จะไม่ถูกบันทึกคู่กับสถานที่เลย ตั้งกว้างกว่าตัวกรองเพื่อให้ Day Trip planner ใช้ได้",
            note: NEW_VENUES_ONLY,
            used_in: [inIngestion("จับคู่สถานี", "services/transit/transit.service.go")],
            schema: positiveInt(120)
        },
        {
            key: "TRANSIT_STATIONS_PER_VENUE",
            label: "จำนวนสถานีต่อสถานที่",
            type: "number",
            unit: "สถานี",
            description: "เก็บสถานีที่ใกล้ที่สุดไว้กี่สถานีต่อหนึ่งสถานที่",
            note: NEW_VENUES_ONLY,
            used_in: [inIngestion("จับคู่สถานี", "services/transit/transit.service.go")],
            schema: positiveInt(20)
        },
        {
            key: "TRANSIT_VENUE_BATCH",
            label: "จำนวนสถานที่ที่จับคู่ต่อรอบ",
            type: "number",
            unit: "สถานที่",
            description: "ท้ายรอบ Process แต่ละรอบ จับคู่สถานีให้สถานที่ที่ยังไม่มีข้อมูลได้มากสุดกี่แห่ง และเป็นขนาดชุดของงานคำนวณเวลาเดินใหม่ที่กดจากหน้า Dashboard",
            used_in: [inIngestion("จับคู่สถานี", "services/transit/transit.service.go")],
            schema: positiveInt(10_000)
        },
        {
            key: "OSRM_BASE_URL",
            label: "OSRM base URL",
            type: "url",
            allow_empty: true,
            description: "ที่อยู่ของ OSRM ที่ใช้คำนวณเวลาเดินตามถนนจริง เช่น http://osrm:5000",
            note: `เว้นว่างได้ จะประมาณจากระยะเส้นตรงแทน ${NEW_VENUES_ONLY}`,
            used_in: [inIngestion("คำนวณเวลาเดิน", "providers/walking/walking.go"), inCore("เวลาเดินทางของ Day Trip", "services/travel-time.service.ts")],
            schema: z.union([z.string().trim().length(0), url], "must be empty or a URL starting with http:// or https://")
        },
        {
            key: "TRANSIT_OVERPASS_URL",
            label: "Overpass API URL",
            type: "url",
            description: "ที่อยู่ของ Overpass API (OpenStreetMap) ที่ใช้ดึงรายชื่อสถานี BTS/MRT",
            used_in: [inIngestion("ดึงรายชื่อสถานี", "providers/overpass/overpass.go")],
            schema: url
        },
        {
            key: "TRANSIT_STATION_REFRESH_INTERVAL",
            label: "อายุของรายชื่อสถานี",
            type: "duration",
            description: "รายชื่อสถานีเก่ากว่านี้เมื่อไร รอบ Process ถัดไปจะดึงใหม่ (720h คือ 30 วัน)",
            note: "ต้องไม่ต่ำกว่า 1h เพราะ Overpass เป็นบริการสาธารณะ",
            used_in: [inIngestion("ดึงรายชื่อสถานี", "services/transit/transit.service.go")],
            schema: durationIn("1h", "8760h")
        }
    ]),

    ...group("storage", [
        {
            key: "SUPABASE_URL",
            label: "Supabase project URL",
            type: "url",
            allow_empty: true,
            description: "ที่อยู่ของโปรเจกต์ Supabase ที่ใช้เก็บรูปโพสต์ เช่น https://xxxx.supabase.co",
            note: "ต้องตั้งคู่กับ SUPABASE_SECRET_KEY เว้นว่างได้ จะไม่เก็บรูปและใช้ลิงก์ของ Instagram ที่หมดอายุได้แทน",
            used_in: [inIngestion("เก็บรูปโพสต์", "providers/supabasestorage/supabasestorage.go")],
            schema: z.union([z.string().trim().length(0), url], "must be empty or a URL starting with http:// or https://")
        },
        {
            key: "SUPABASE_SECRET_KEY",
            label: "Supabase secret key",
            secret: true,
            description: "Secret key ของโปรเจกต์ (ขึ้นต้นด้วย sb_secret_) ใช้อัปโหลดรูปเข้า bucket post-images ซึ่งระบบสร้างให้เองครั้งแรก",
            note: "key นี้เข้าถึงข้อมูลได้ทั้งโปรเจกต์ ควรสร้าง key แยกสำหรับ Ingestion-Service จะได้ยกเลิกเฉพาะตัวนี้ได้",
            used_in: [inIngestion("เก็บรูปโพสต์", "providers/supabasestorage/supabasestorage.go")],
            schema: nonEmpty
        }
    ]),

    ...group("feature", [
        {
            key: "DAY_TRIP_ENABLED",
            owner: "core-api",
            label: "เปิดใช้ทริป 1 วัน (Day Trip)",
            type: "boolean",
            description: "ปิดแล้วปุ่มวางแผนทริปและเพิ่มในทริปจะหายจากหน้าเว็บ และ API ของ Day Trip จะตอบว่าไม่พร้อมใช้งาน รวมถึงลิงก์ทริปที่แชร์ไปแล้ว",
            note: "ทริปที่บันทึกไว้ไม่ถูกลบ เปิดกลับมาก็ใช้ได้เหมือนเดิม หน้าเว็บที่เปิดค้างอยู่จะเห็นผลเมื่อรีเฟรช",
            used_in: [inCore("Day Trip API", "middleware/day-trip-enabled.ts"), inFrontend("ปุ่มและหน้า Day Trip", "lib/day-trip.ts")],
            schema: boolean
        }
    ]),

    ...group("map", [
        {
            key: "VENUE_ICON_SIZE_PX",
            owner: "core-api",
            label: "ขนาดไอคอนสถานที่",
            type: "number",
            unit: "px",
            description: "ความสูงของไอคอนสถานที่บนแผนที่ ความกว้างปรับตามสัดส่วนเอง และไอคอนที่ถูกเลือกจะใหญ่ขึ้นอีกหนึ่งในสาม",
            note: "ตั้งได้ 16 ถึง 128 มีผลเมื่อเปิดหรือรีเฟรชหน้าเว็บ ใช้เฉพาะสถานที่ที่มีไอคอนของตัวเอง ไม่มีผลกับหมุดปกติ ไฟล์ไอคอนสูง 128px ถ้าตั้งเกิน 64 อาจเห็นไม่คมบนจอมือถือ",
            used_in: [inFrontend("ไอคอนสถานที่บนแผนที่", "components/naidee/map-pin-icon.ts")],
            schema: wholeNumber(16, 128)
        }
    ]),

    ...group("schedule", [
        {
            key: "CRON_SCHEDULE",
            label: "รอบเวลา Ingest",
            type: "cron",
            description: "ตารางเวลาที่ดึงโพสต์จาก Instagram เอง",
            used_in: [inIngestion("Ingest", "cron/cron.go")],
            schema: cron
        },
        {
            key: "FILTER_CRON_SCHEDULE",
            label: "รอบเวลา Filter",
            type: "cron",
            description: "ตารางเวลาที่คัดโพสต์ใหม่ ควรถี่กว่า Process เพราะ Process ใช้ได้เฉพาะโพสต์ที่ผ่าน Filter แล้ว",
            note: "ถ้ารอบก่อนยังไม่จบ รอบใหม่จะถูกข้าม",
            used_in: [inIngestion("Filter", "cron/cron.go")],
            schema: cron
        },
        {
            key: "PROCESSING_CRON_SCHEDULE",
            label: "รอบเวลา Process",
            type: "cron",
            description: "ตารางเวลาที่สกัดข้อมูล event และจับคู่สถานีรถไฟฟ้า",
            note: "ถ้ารอบก่อนยังไม่จบ รอบใหม่จะถูกข้าม",
            used_in: [inIngestion("Process", "cron/cron.go")],
            schema: cron
        },
        {
            key: "WORKER_CONCURRENCY",
            label: "จำนวนบัญชี IG ที่ดึงพร้อมกัน",
            type: "number",
            unit: "บัญชี",
            description: "ขั้น Ingest ดึงโพสต์จากกี่บัญชีพร้อมกัน",
            note: "ถ้าสูงเกินไปอาจติด rate limit ของ Graph API",
            used_in: [inIngestion("Ingest", "services/ingestion/ingestion.service.go")],
            schema: positiveInt(20)
        },
        {
            key: "RUN_ON_STARTUP",
            label: "รัน Ingest ทันทีที่ service เริ่ม",
            type: "boolean",
            apply: "restart",
            description: "เปิดแล้วจะรัน Ingest หนึ่งรอบทุกครั้งที่ service เริ่มทำงาน ไม่ต้องรอตารางเวลา",
            note: NEXT_BOOT,
            used_in: [inIngestion("Ingest", "cron/cron.go")],
            schema: boolean
        },
        {
            key: "FILTER_RUN_ON_STARTUP",
            label: "รัน Filter ทันทีที่ service เริ่ม",
            type: "boolean",
            apply: "restart",
            description: "เปิดแล้วจะรัน Filter หนึ่งรอบทุกครั้งที่ service เริ่มทำงาน",
            note: NEXT_BOOT,
            used_in: [inIngestion("Filter", "cron/cron.go")],
            schema: boolean
        },
        {
            key: "PROCESSING_RUN_ON_STARTUP",
            label: "รัน Process ทันทีที่ service เริ่ม",
            type: "boolean",
            apply: "restart",
            description: "เปิดแล้วจะรัน Process หนึ่งรอบทุกครั้งที่ service เริ่มทำงาน",
            note: NEXT_BOOT,
            used_in: [inIngestion("Process", "cron/cron.go")],
            schema: boolean
        }
    ]),

    ...group("alert", [
        {
            key: "GOOGLE_CHAT_WEBHOOK_URL",
            label: "Google Chat webhook",
            secret: true,
            type: "url",
            description: "Webhook ของห้อง Google Chat ที่รับแจ้งเตือนเมื่อ Ingest เจอปัญหาร้ายแรง",
            note: "ถ้าไม่ได้ตั้งไว้ จะไม่มีการแจ้งเตือน แต่ยังดูได้ใน log การกดทดสอบจะส่งข้อความจริงเข้าห้อง",
            used_in: [inIngestion("Ingest", "providers/googlechat/googlechat.go")],
            schema: url
        }
    ]),

    ...group("system", [
        {
            key: "LLM_LOG_RETENTION_DAYS",
            label: "อายุของ LLM call log",
            type: "number",
            unit: "วัน",
            description: "เก็บ request และ response ของ LLM (ที่ดูในหน้า Run history) ไว้กี่วัน ตั้ง 0 เพื่อเก็บตลอด",
            note: "log ที่เก่ากว่านี้จะถูกลบถาวร กู้คืนไม่ได้ ระบบลบทุก 6 ชั่วโมงและตอน service เริ่ม",
            used_in: [{ service: "Ingestion-Service", stage: "ลบ log เก่า", file: "cmd/ingestion-service/main.go" }],
            schema: wholeNumber(0, 3650)
        },
        {
            key: "CONFIG_REFRESH_INTERVAL",
            label: "ความถี่ในการอ่าน config ใหม่",
            type: "duration",
            description: "Ingestion-Service อ่านค่าจากหน้านี้ซ้ำทุกเท่าไร เป็นตัวสำรองเท่านั้น เพราะการกดบันทึกมีผลทันทีอยู่แล้ว",
            used_in: [{ service: "Ingestion-Service", stage: "อ่าน config", file: "cmd/ingestion-service/main.go" }],
            schema: durationIn("5s", "24h")
        }
    ])
];

export function findConfigKey(key: string): ConfigKey | undefined {
    return CONFIG_KEYS.find((entry) => entry.key === key);
}
