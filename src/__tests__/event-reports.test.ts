import { test } from "node:test";
import assert from "node:assert/strict";
import { bangkokIso, editedFields, eventCorrections, venueCorrections } from "@/libs/corrections";
import { eventChanges } from "@/repositories/event-reports.repository";
import { eventCorrectionSchema, reportCreateSchema } from "@/schemas/event-report.schema";

const event = {
    id: BigInt(1), is_event: true, title: "Jazz", address_detail: null, start_at: new Date("2026-12-31T17:00:00Z"), end_at: null, start_time_known: false, end_time_known: false,
    price_text: null, price_min: null, price_max: null, categories: ["music"], tags: ["jazz"], registration_url: null, review_status: "auto_published",
    venue: { id: BigInt(5), name: "BACC", name_th: null }
};
const answer = { title: "Jazz", start_date: "2027-01-01T00:00:00+07:00", start_time_known: false, price_min: null, venue_name: "BACC", venue_name_th: null };

test("a correction keeps the old value, the new one and the model's answer", () => {
    const after = { ...event, start_at: new Date("2027-01-02T12:00:00Z"), start_time_known: true, categories: ["music"], venue: { id: BigInt(6), name: "TCDC", name_th: "ทีซีดีซี" } };
    const rows = eventCorrections(event, after, answer);
    assert.deepEqual(rows.map((row) => row.field), ["start_at", "start_time_known", "venue_id"]);
    assert.deepEqual(rows[0], {
        entity_type: "event", entity_id: BigInt(1), field: "start_at", origin: "ai",
        old_value: "2027-01-01T00:00:00+07:00", new_value: "2027-01-02T19:00:00+07:00", ai_value: "2027-01-01T00:00:00+07:00"
    });
    assert.equal(rows[1].ai_value, false);
    assert.deepEqual(rows[2].old_value, { id: "5", name: "BACC", name_th: null });
    assert.deepEqual(rows[2].ai_value, { name: "BACC", name_th: null });
    assert.deepEqual(eventCorrections(event, { ...event }, answer), []);
    assert.equal(eventCorrections(event, { ...event, review_status: "rejected" }, null)[0].origin, "system");
});

test("a wrong pin is the geocoder's mistake, not the model's", () => {
    const venue = { id: BigInt(5), name: "BACC", name_th: null, address_text: null, lat: 7.5, lng: 99, marker_icon: null, radius_m: null };
    const rows = venueCorrections(venue, { ...venue, name: "Bangkok Art and Culture Centre", lat: 13.74, lng: 100.53 }, answer);
    assert.deepEqual(rows.map(({ field, origin, ai_value }) => [field, origin, ai_value]), [["name", "ai", "BACC"], ["lat", "geocoder", null], ["lng", "geocoder", null]]);
});

test("a corrected time is kept from Ingestion together with whether it is known", () => {
    const [row] = eventCorrections(event, { ...event, start_at: new Date("2027-01-02T00:00:00Z") }, null);
    assert.deepEqual(editedFields(["title"], [row]), ["title", "start_at", "start_time_known"]);
    assert.equal(bangkokIso(new Date("2026-12-31T17:00:00Z")), "2027-01-01T00:00:00+07:00");
});

test("an edit cannot leave the event with impossible dates or prices", () => {
    const day = (value: string) => new Date(value);
    assert.throws(() => eventChanges(event, { end_at: day("2026-01-01T00:00:00Z") }), /end_at/);
    const evening = { start_at: day("2027-01-02T12:00:00Z"), end_at: day("2027-01-01T17:00:00Z") };
    assert.ok(eventChanges(event, evening));
    assert.throws(() => eventChanges(event, { ...evening, end_time_known: true }), /end_at/);
    assert.throws(() => eventChanges({ ...event, price_min: 500 }, { price_max: 100 }), /price_max/);
    assert.deepEqual(eventChanges(event, { start_at: null }), { start_at: null, start_time_known: false });
    // A row that was already wrong can still have its title corrected.
    assert.deepEqual(eventChanges({ ...event, price_min: 5, price_max: 1 }, { title: "x" }), { title: "x" });
});

test("request bodies are checked", () => {
    assert.ok(reportCreateSchema.safeParse({ topic: "venue" }).success);
    assert.ok(!reportCreateSchema.safeParse({ topic: "other" }).success);
    const ok = (body: unknown) => eventCorrectionSchema.safeParse(body).success;
    assert.ok(ok({ event: { title: null, start_at: "2027-01-02T19:00:00+07:00" }, venue: { id: "5", radius_m: 50 }, report_ids: ["1"] }));
    assert.ok(ok({ new_venue: { name: "New" } }));
    for (const bad of [
        { event: { registration_url: "javascript:alert(1)" } },
        { event: { categories: ["food"] } },
        { event: { raw_post_id: 3 } },
        { event: { start_at: "2027-01-02" } },
        { new_venue: { name: "New", lat: 13 } },
        { new_venue: { name: "New" }, event: { venue_id: "3" } }
    ]) assert.ok(!ok(bad), JSON.stringify(bad));
});
