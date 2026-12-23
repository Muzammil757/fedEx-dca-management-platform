"use client";

// Dropdown-based rule builder (docs/PLAN.md section 6, "Rule builder"): the
// fields, operators and actions come from src/lib/automation/rules.ts, the
// same definitions the API validates against.
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ACTION_LABELS,
  ACTIONS_FOR,
  ENUM_OPS,
  NOTIFY_ROLE_LABELS,
  NOTIFY_ROLES_FOR,
  NUMBER_OPS,
  OP_LABELS,
  fieldsFor,
  type Action,
  type ActionType,
  type Condition,
  type NotifyRole,
} from "@/lib/automation/rules";
import { governanceApi, type RuleBody, type RuleDto } from "@/lib/data/governance-api";

type Subject = "case" | "agency";
const MAX_ITEMS = 5;

const OPTION_LABELS: Record<string, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  allocated: "Allocated",
  contacted: "Contacted",
  negotiating: "Negotiating",
  payment_plan: "Payment plan",
  escalated: "Escalated",
  legal_review: "Legal review",
};

function defaultCondition(subject: Subject): Condition {
  const [field, def] = Object.entries(fieldsFor(subject))[0]!;
  return def.kind === "number"
    ? { field, op: "gte", value: def.min }
    : { field, op: "eq", value: def.options[0]! };
}

function conditionFor(subject: Subject, field: string): Condition {
  const def = fieldsFor(subject)[field]!;
  return def.kind === "number"
    ? { field, op: "gte", value: def.min }
    : { field, op: "eq", value: def.options[0]! };
}

function actionFor(type: ActionType, subject: Subject): Action {
  if (type === "set_status") return { type, status: "negotiating" };
  if (type === "notify") return { type, role: NOTIFY_ROLES_FOR[subject][0]! };
  return { type } as Action;
}

export function RuleBuilderDialog({
  open,
  onOpenChange,
  rule,
  minAgencyCases,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule: RuleDto | null; // null: a new rule
  minAgencyCases: number;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [subject, setSubject] = useState<Subject>("case");
  const [active, setActive] = useState(true);
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? "");
    setDescription(rule?.description ?? "");
    setSubject(rule?.subject ?? "case");
    setActive(rule?.active ?? true);
    setConditions(rule?.conditions ?? [defaultCondition("case")]);
    setActions(rule?.actions ?? [{ type: "escalate" }]);
  }, [open, rule]);

  const fields = fieldsFor(subject);
  const usedFields = new Set(conditions.map((c) => c.field));
  const usedActions = new Set(actions.map((a) => (a.type === "notify" ? `notify:${a.role}` : a.type)));

  const changeSubject = (next: Subject) => {
    setSubject(next);
    setConditions([defaultCondition(next)]);
    setActions([actionFor(ACTIONS_FOR[next][0]!, next)]);
  };
  const setCondition = (i: number, c: Condition) => setConditions((list) => list.map((x, j) => (j === i ? c : x)));
  const setAction = (i: number, a: Action) => setActions((list) => list.map((x, j) => (j === i ? a : x)));

  const save = async () => {
    if (!name.trim()) {
      toast.error("Give the rule a name");
      return;
    }
    setSaving(true);
    const body: RuleBody = { name: name.trim(), description: description.trim() || null, subject, active, conditions, actions };
    const result = rule
      ? await governanceApi.updateRule(rule.id, { name: body.name, description: body.description, active, conditions, actions })
      : await governanceApi.createRule(body);
    setSaving(false);
    if (!result.ok) {
      toast.error("The rule was not saved", { description: result.error });
      return;
    }
    toast.success(rule ? "Rule updated" : "Rule created");
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{rule ? "Edit rule" : "New automation rule"}</DialogTitle>
          <DialogDescription>
            When every condition holds, the daily SLA job takes the actions. Actions that would change nothing are skipped.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rule-name">Name</Label>
              <Input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label>Applies to</Label>
              <Select value={subject} onValueChange={(v) => changeSubject(v as Subject)} disabled={!!rule}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="case">Each open case</SelectItem>
                  <SelectItem value="agency">Each agency</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rule-description">Description (optional)</Label>
            <Textarea id="rule-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
          </div>

          {/* Conditions */}
          <div className="space-y-2">
            <Label>When (all of)</Label>
            {conditions.map((c, i) => {
              const def = fields[c.field]!;
              return (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-divider bg-canvas p-2.5">
                  <Select value={c.field} onValueChange={(f) => setCondition(i, conditionFor(subject, f))}>
                    <SelectTrigger className="w-full sm:w-64"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(fields).map(([key, f]) => (
                        <SelectItem key={key} value={key} disabled={key !== c.field && usedFields.has(key)}>{f.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={c.op}
                    onValueChange={(op) =>
                      def.kind === "number"
                        ? setCondition(i, { field: c.field, op: op as (typeof NUMBER_OPS)[number], value: Number(c.value) })
                        : setCondition(i, {
                            field: c.field,
                            op: op as (typeof ENUM_OPS)[number],
                            value: op === "eq" ? (Array.isArray(c.value) ? c.value[0]! : String(c.value)) : Array.isArray(c.value) ? c.value : [String(c.value)],
                          })
                    }
                  >
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(def.kind === "number" ? NUMBER_OPS : ENUM_OPS).map((op) => (
                        <SelectItem key={op} value={op}>{OP_LABELS[op]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {def.kind === "number" ? (
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        className="w-24"
                        min={def.min}
                        max={def.max}
                        value={Number(c.value)}
                        onChange={(e) => setCondition(i, { field: c.field, op: c.op as (typeof NUMBER_OPS)[number], value: Number(e.target.value) })}
                      />
                      <span className="text-xs text-muted-foreground">{def.unit}</span>
                    </div>
                  ) : c.op === "eq" ? (
                    <Select value={String(c.value)} onValueChange={(v) => setCondition(i, { field: c.field, op: "eq", value: v })}>
                      <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {def.options.map((o) => <SelectItem key={o} value={o}>{OPTION_LABELS[o] ?? o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="flex flex-wrap gap-3">
                      {def.options.map((o) => {
                        const list = Array.isArray(c.value) ? c.value : [String(c.value)];
                        return (
                          <label key={o} className="flex items-center gap-1.5 text-sm">
                            <Checkbox
                              checked={list.includes(o)}
                              onCheckedChange={(on) =>
                                setCondition(i, {
                                  field: c.field,
                                  op: c.op as (typeof ENUM_OPS)[number],
                                  value: on ? [...list, o] : list.filter((x) => x !== o),
                                })
                              }
                            />
                            {OPTION_LABELS[o] ?? o}
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto"
                    aria-label="Remove condition"
                    disabled={conditions.length === 1}
                    onClick={() => setConditions((list) => list.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            {subject === "agency" && (
              <p className="text-xs text-muted-foreground">
                An agency with fewer than {minAgencyCases} cases finished in the last 30 days has no compliance figure, so the rule does not fire for it.
              </p>
            )}
            <Button
              variant="outline"
              size="sm"
              className="gap-1"
              disabled={conditions.length >= Math.min(MAX_ITEMS, Object.keys(fields).length)}
              onClick={() => {
                const free = Object.keys(fields).find((f) => !usedFields.has(f));
                if (free) setConditions((list) => [...list, conditionFor(subject, free)]);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add condition
            </Button>
          </div>

          {/* Actions */}
          <div className="space-y-2">
            <Label>Then</Label>
            {actions.map((a, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-divider bg-canvas p-2.5">
                <Select value={a.type} onValueChange={(t) => setAction(i, actionFor(t as ActionType, subject))}>
                  <SelectTrigger className="w-full sm:w-72"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ACTIONS_FOR[subject].map((t) => (
                      <SelectItem key={t} value={t} disabled={t !== a.type && t !== "notify" && usedActions.has(t)}>{ACTION_LABELS[t]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {a.type === "notify" && (
                  <Select value={a.role} onValueChange={(r) => setAction(i, { type: "notify", role: r as NotifyRole })}>
                    <SelectTrigger className="w-full sm:w-52"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {NOTIFY_ROLES_FOR[subject].map((r) => (
                        <SelectItem key={r} value={r} disabled={r !== a.role && usedActions.has(`notify:${r}`)}>{NOTIFY_ROLE_LABELS[r]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto"
                  aria-label="Remove action"
                  disabled={actions.length === 1}
                  onClick={() => setActions((list) => list.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              className="gap-1"
              disabled={actions.length >= MAX_ITEMS}
              onClick={() => {
                const free = ACTIONS_FOR[subject].find((t) => t !== "notify" && !usedActions.has(t));
                const role = NOTIFY_ROLES_FOR[subject].find((r) => !usedActions.has(`notify:${r}`));
                if (free) setActions((list) => [...list, actionFor(free, subject)]);
                else if (role) setActions((list) => [...list, { type: "notify", role }]);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add action
            </Button>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} /> Active (runs in the daily SLA job)
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? "Saving…" : rule ? "Save changes" : "Create rule"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
