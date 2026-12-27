// What the browser keeps, and the only place that reads or writes it. Values are JSON. It can be full, refused or
// damaged: the app then works without it, and forgets.
//
// For this browser (`local`)            For this tab (`session`)
//   locale            last language       draft:<problem>:<thread>   message being written
//   shell             sidebar             solutions:<problem>        forms open on a page
//   view, group       list of problems    decision:<problem>
//   layout            chat beside a page  write:<problem>            request to an agent
//   chat-width                            answers:<problem>          to its questions
//   seen:<problem>    last message seen   setup                      answers of the setup
//   draft:<problem>   page not saved yet
//   writer            agent asked last to write a page

const area = (where: () => Storage) => ({
  read<T>(key: string, fallback: T): T {
    try {
      return JSON.parse(where().getItem(`agora:${key}`) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  },
  /** `null` forgets the key. */
  write(key: string, value: unknown) {
    try {
      if (value === null) where().removeItem(`agora:${key}`);
      else where().setItem(`agora:${key}`, JSON.stringify(value));
    } catch {
      // Nothing to do: the value stays on screen, and is not found next time.
    }
  },
});

export const local = area(() => localStorage);
export const session = area(() => sessionStorage);
