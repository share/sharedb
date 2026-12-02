declare module 'ot-json0' {
  export const type: {name: string; uri: string};
}

declare module 'arraydiff' {
  function arraydiff<T>(
    before: T[],
    after: T[],
    equalFn?: (a: T, b: T) => boolean
  ): Array<arraydiff.InsertDiff<T> | arraydiff.RemoveDiff | arraydiff.MoveDiff>;

  namespace arraydiff {
    class InsertDiff<T> {
      constructor(index: number, values: T[]);
      type: 'insert';
      index: number;
      values: T[];
    }

    class RemoveDiff {
      constructor(index: number, howMany: number);
      type: 'remove';
      index: number;
      howMany: number;
    }

    class MoveDiff {
      constructor(from: number, to: number, howMany: number);
      type: 'move';
      from: number;
      to: number;
      howMany: number;
    }
  }

  export = arraydiff;
}
