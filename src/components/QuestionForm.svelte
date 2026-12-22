<script lang="ts">
  import { untrack } from 'svelte'
  import { answer } from '../lib/code.svelte'
  import { t } from '../lib/i18n'
  import type { Question } from '../lib/protocol'

  // Claude's AskUserQuestion tool: up to four questions, each with a few options and room for a free answer.
  let { id, questions }: { id: string; questions: Question[] } = $props()

  let picked = $state(untrack(() => questions.map(() => [] as string[])))
  let other = $state(untrack(() => questions.map(() => '')))

  function toggle(i: number, label: string) {
    const now = picked[i]!
    if (questions[i]!.multiSelect) picked[i] = now.includes(label) ? now.filter((l) => l !== label) : [...now, label]
    else {
      picked[i] = [label]
      other[i] = ''
    }
  }

  const value = (i: number) => [...picked[i]!, other[i]!.trim()].filter(Boolean).join(', ')
  const ready = $derived(questions.every((_, i) => value(i)))

  function submit(e: SubmitEvent) {
    e.preventDefault()
    if (ready) void answer(id, { allow: true, answers: Object.fromEntries(questions.map((q, i) => [q.question, value(i)])) })
  }
</script>

<form class="qform" onsubmit={submit}>
  {#each questions as q, i (q.question)}
    <fieldset>
      <legend><span class="chip">{q.header}</span>{q.question}</legend>
      {#each q.options as option (option.label)}
        <button
          type="button"
          class="opt"
          class:on={picked[i]!.includes(option.label)}
          aria-pressed={picked[i]!.includes(option.label)}
          onclick={() => toggle(i, option.label)}
        >
          <b>{option.label}</b>
          <span>{option.description}</span>
        </button>
      {/each}
      <input
        bind:value={other[i]}
        oninput={() => !q.multiSelect && (picked[i] = [])}
        placeholder={t.otherAnswer}
        aria-label={t.otherAnswer}
        autocomplete="off"
      />
    </fieldset>
  {/each}
  <div class="ask">
    <button class="primary" disabled={!ready}>{t.submit}</button>
    <button type="button" class="ghost" onclick={() => answer(id, { allow: false })}>{t.skip}</button>
  </div>
</form>
