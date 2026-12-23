"use client";

// An agency's allocation settings (docs/PLAN.md 5.3): the case cap and the
// customer segments it specializes in. The enterprise admin edits them
// (PATCH /api/dca-agencies/:id); everyone else sees them read-only.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/cases/case-display";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Bar } from "@/components/shared/status";
import type { CustomerSegment, DcaAgency } from "@/lib/data/types";

const SEGMENTS: { value: CustomerSegment; label: string }[] = [
  { value: "consumer", label: "Consumer" },
  { value: "commercial", label: "Commercial" },
];

export function AllocationSettings({
  agency,
  openCases,
  canEdit,
  onSaved,
}: {
  agency: DcaAgency;
  openCases: number;
  canEdit: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const [cap, setCap] = useState(String(agency.maxActiveCases));
  const [segments, setSegments] = useState<CustomerSegment[]>(agency.specializations);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCap(String(agency.maxActiveCases));
    setSegments(agency.specializations);
    setError(null);
  }, [agency.id, agency.maxActiveCases, agency.specializations]);

  const capNumber = Number(cap);
  const capValid = cap.trim() !== "" && Number.isInteger(capNumber) && capNumber >= 0 && capNumber <= 100000;
  const changed =
    capNumber !== agency.maxActiveCases ||
    segments.length !== agency.specializations.length ||
    segments.some((s) => !agency.specializations.includes(s));
  const loadPct = agency.maxActiveCases > 0 ? Math.min(100, (openCases / agency.maxActiveCases) * 100) : 100;

  const toggle = (segment: CustomerSegment) =>
    setSegments((prev) => (prev.includes(segment) ? prev.filter((s) => s !== segment) : [...prev, segment]));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/dca-agencies/${agency.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        // Order as listed, so the stored array is stable.
        body: JSON.stringify({
          maxActiveCases: capNumber,
          specializations: SEGMENTS.map((s) => s.value).filter((v) => segments.includes(v)),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error ?? `Could not save (error ${response.status})`);
        return;
      }
      toast.success(`Allocation settings saved for ${agency.agencyName}`);
      await onSaved();
    } catch {
      setError("The server could not be reached. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Open cases / case cap</span>
          <span className="font-medium tabular-nums">
            {openCases} / {agency.maxActiveCases}
          </span>
        </div>
        <Bar
          percent={loadPct}
          colorClass={openCases >= agency.maxActiveCases ? "bg-danger" : loadPct >= 80 ? "bg-gold" : "bg-success"}
          label={`${openCases} of ${agency.maxActiveCases} open cases`}
        />
        <p className="text-xs text-muted-foreground">
          {openCases >= agency.maxActiveCases
            ? "At its cap: auto-allocation skips this agency until cases close."
            : `${agency.maxActiveCases - openCases} more case${agency.maxActiveCases - openCases === 1 ? "" : "s"} before auto-allocation skips it.`}
        </p>
      </div>

      {canEdit ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`cap-${agency.id}`}>Case cap</Label>
            <Input
              id={`cap-${agency.id}`}
              type="number"
              min={0}
              max={100000}
              step={1}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              className="w-32"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Specializes in</Label>
            <div className="flex flex-wrap gap-x-4">
              {SEGMENTS.map((s) => (
                <label key={s.value} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11">
                  <Checkbox checked={segments.includes(s.value)} onCheckedChange={() => toggle(s.value)} />
                  {s.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              A match with the customer&apos;s segment adds 15% to the agency&apos;s fit score.
            </p>
          </div>
          <FormError message={error} />
          <Button size="sm" onClick={save} disabled={saving || !changed || !capValid}>
            {saving ? "Saving..." : "Save settings"}
          </Button>
        </div>
      ) : (
        <p className="text-sm">
          <span className="text-muted-foreground">Specializes in: </span>
          <span className="font-medium">
            {agency.specializations.length > 0
              ? SEGMENTS.filter((s) => agency.specializations.includes(s.value))
                  .map((s) => s.label)
                  .join(", ")
              : "No segment"}
          </span>
        </p>
      )}
    </div>
  );
}
