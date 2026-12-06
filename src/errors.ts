export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function errorText(error: unknown): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data: unknown }).data;
    if (typeof data === "string" && data.trim()) return data;
  }
  if (error instanceof Error) {
    return error.message
      .replace(/^\[Request ID:[^\]]+\]\s*/, "")
      .replace(/^Uncaught ConvexError:\s*/, "")
      .replace(/^ConvexError:\s*/, "");
  }
  return "Something went wrong";
}
