const prompts = {
  讲解: '请用简单的中文解释这段内容。先用一句话概括，再分步说明关键点。',
  举例: '请用一个贴近实际的小例子解释这段内容，并指出一个容易混淆的地方。',
  出题: '请根据这段内容出一道自测题，等我回答后再给出分析。',
}

export function makePrompt(mode, text) {
  return Object.hasOwn(prompts, mode) && text.trim()
    ? prompts[mode] +
        '\n\n' +
        text
          .trim()
          .split('\n')
          .map((s) => '> ' + s)
          .join('\n')
    : ''
}
