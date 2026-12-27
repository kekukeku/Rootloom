import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import type { FlexDate, Person } from "../../types/domain";
import type { GenealogyGraph } from "../../types/graph";
import { formatFlexDateDetail } from "../../lib/dateFormat";
import { useGenealogyStore } from "../../store/useGenealogyStore";
import { FlexDatePicker } from "../common/FlexDatePicker";

interface EventListProps {
  person: Person;
  graph: GenealogyGraph;
}

export function EventList({ person, graph }: EventListProps) {
  const createEvent = useGenealogyStore((s) => s.createEvent);
  const deleteEvent = useGenealogyStore((s) => s.deleteEvent);

  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState("career");
  const [eventDate, setEventDate] = useState<FlexDate | null>(null);
  const [place, setPlace] = useState("");
  const [description, setDescription] = useState("");
  const [sourceCitation, setSourceCitation] = useState("");

  const events = graph.events.filter((ev) => ev.personId === person.id);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await createEvent({
      personId: person.id,
      eventType,
      title: title.trim(),
      eventDate,
      place: place.trim() || null,
      description: description.trim(),
      sourceCitation: sourceCitation.trim() || null,
    });
    setTitle("");
    setEventDate(null);
    setPlace("");
    setDescription("");
    setSourceCitation("");
    setAdding(false);
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-[var(--ink-primary)]">
          个人大事记 ({events.length})
        </h3>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--accent-vermilion)] hover:bg-[var(--accent-vermilion-soft)]"
        >
          <Plus className="h-3 w-3" />
          记录事件
        </button>
      </div>

      {adding && (
        <form
          onSubmit={handleCreate}
          className="space-y-2.5 rounded-xl border border-[var(--accent-vermilion)]/40 bg-[var(--bg-card)] p-3"
        >
          <input
            required
            className="archival-input py-1.5 text-xs"
            placeholder="事件标题，如：中举 / 迁居上海 / 编印族谱"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              className="archival-input py-1 text-xs"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
            >
              <option value="career">履历</option>
              <option value="migration">迁徙</option>
              <option value="education">学历/科举</option>
              <option value="genealogy">修谱</option>
              <option value="adoption">过继/立嗣</option>
              <option value="other">其他</option>
            </select>
            <input
              className="archival-input py-1 text-xs"
              placeholder="地点"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          </div>
          <FlexDatePicker
            label="事件日期"
            value={eventDate}
            onChange={setEventDate}
          />
          <textarea
            className="archival-input min-h-16 text-xs"
            placeholder="事件经过描述"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <input
            className="archival-input py-1 text-xs"
            placeholder="史料来源（如：《崇本堂旧序》）"
            value={sourceCitation}
            onChange={(e) => setSourceCitation(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-[11px] text-[var(--ink-secondary)]"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[var(--accent-vermilion)] px-3 py-1 text-[11px] font-medium text-[#FAF8F5]"
            >
              保存
            </button>
          </div>
        </form>
      )}

      {events.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-center text-[var(--ink-muted)]">
          暂无大事记，可记录迁徙、科举、修谱等史料
        </p>
      ) : (
        <div className="space-y-2.5">
          {events.map((ev) => (
            <div
              key={ev.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-[var(--ink-primary)]">
                    {ev.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                    {formatFlexDateDetail(ev.eventDate)}
                    {ev.place ? ` · ${ev.place}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteEvent(ev.id)}
                  className="rounded p-1 text-[var(--ink-muted)] hover:text-[var(--accent-vermilion)]"
                  title="删除事件"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {ev.description && (
                <p className="mt-1.5 leading-relaxed text-[var(--ink-secondary)]">
                  {ev.description}
                </p>
              )}
              {ev.sourceCitation && (
                <p className="mt-1.5 text-[10px] text-[var(--accent-indigo)]">
                  史料出处：{ev.sourceCitation}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
