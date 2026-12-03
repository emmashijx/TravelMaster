import { useState } from "react";
import type { FormEvent } from "react";
import type { CreateTripInput } from "@travelmaster/contracts";
import { countries, readTimeZone, timeZoneForCountry } from "./travel-options.ts";
import type { TravelOption } from "./travel-options.ts";
import { DestinationSelector, TimeZoneSelector } from "./travel-selectors.tsx";
import "./travel-selectors.css";

function readDestinations(destination: string): TravelOption[] {
  if (!destination) return [];
  const lookup = (name: string) => countries.find(country =>
    country.label === name || country.detail.toLowerCase() === name.toLowerCase(),
  );
  const exact = lookup(destination);
  if (exact) return [exact];
  const parts = destination.split(/\s*(?:[、，,&]|\band\b)\s*/i);
  const known = parts.map(lookup);
  if (known.every(option => option !== undefined)) return [...new Set(known)];
  return [{ id: "", label: destination, detail: "" }];
}

export function TripForm({ initial, disabled, onSave }: {
  initial?: CreateTripInput;
  disabled?: boolean;
  onSave: (input: CreateTripInput) => Promise<void>;
}) {
  const [destinations, setDestinations] = useState(() => readDestinations(initial?.destination ?? ""));
  const [timeZone, setTimeZone] = useState(() => readTimeZone(initial?.timeZone));
  const [destinationChanged, setDestinationChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  function updateDestinations(next: TravelOption[]) {
    const firstCountry = destinations.find(country => country.id)?.id;
    const nextFirstCountry = next.find(country => country.id)?.id;
    if (firstCountry !== nextFirstCountry) {
      setTimeZone(timeZoneForCountry(nextFirstCountry));
    }
    setDestinations(next);
    setDestinationChanged(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const destination = initial && !destinationChanged
      ? initial.destination
      : destinations.map(country => country.label).join("、");
    if (!destination || destination.length > 100 || !timeZone) {
      setSaveError(!destination ? "请选择至少一个目的地国家。" :
        destination.length > 100 ? "目的地名称合计不能超过 100 个字符，请减少国家数量。" : "请选择旅行时区。");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      await onSave({
        name: String(fields.get("name") ?? ""),
        destination,
        startDate: String(fields.get("startDate") ?? ""),
        endDate: String(fields.get("endDate") ?? ""),
        timeZone: timeZone.id,
      });
      if (!initial) {
        form.reset();
        setDestinations([]);
        setTimeZone(null);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <label>名称<input name="name" required maxLength={100} defaultValue={initial?.name} /></label>
      <DestinationSelector value={destinations} onChange={updateDestinations} />
      <div className="dates">
        <label>开始日期<input name="startDate" type="date" required defaultValue={initial?.startDate} /></label>
        <label>结束日期<input name="endDate" type="date" required defaultValue={initial?.endDate} /></label>
      </div>
      <TimeZoneSelector value={timeZone} onChange={setTimeZone} />
      {saveError && <p role="alert">{saveError}</p>}
      <button disabled={saving || disabled}>{saving ? "保存中…" : initial ? "保存旅行信息" : "创建旅行"}</button>
    </form>
  );
}
