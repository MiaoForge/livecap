import { domains } from "./focusTopics";
import { researchFocus, selectedResearchArea } from "./researchAreas";

// Keep the existing plain-text focus field readable in saved libraries.
// Preset order is stable because (domain, focus) identifies a library.
export function focusSelection(domain: string, draft: string) {
  const current = domains.find((item) => item.name === domain);
  const choices = new Map<string, string>();
  for (const part of draft.split(/[；;\n]/)) {
    const text = part.trim();
    if (!text) continue;
    const research = domain === "科研" && selectedResearchArea(text);
    choices.set(research ? research.area : text, text);
  }

  function serialize(next: Map<string, string>) {
    const ordered: string[] = [];
    for (const group of current?.groups ?? []) {
      for (const topic of group.topics) {
        const value = next.get(topic);
        if (value) {
          ordered.push(value);
          next.delete(topic);
        }
      }
    }
    return [...ordered, ...next.values()].join("；");
  }

  return {
    current,
    choices,
    focus: serialize(new Map(choices)),
    toggle(topic: string) {
      const next = new Map(choices);
      if (!next.delete(topic)) next.set(topic, topic);
      return serialize(next);
    },
    setVenue(area: string, venue: string) {
      return serialize(new Map(choices).set(area, researchFocus(area, venue)));
    },
  };
}
