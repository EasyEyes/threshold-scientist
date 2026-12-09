/** @jest-environment node */
import { prolificRequest } from "../components/prolificRequest";
const response = (status, retryAfter) =>
  new Response(null, {
    status,
    headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });
const originalFetch = global.fetch;

beforeEach(() => {
  jest.useFakeTimers();
  global.fetch = jest.fn();
  global.window = new EventTarget();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  global.fetch = originalFetch;
  delete global.window;
});
describe("prolificRequest", () => {
  it("honors Retry-After even when the browser comes online", async () => {
    global.fetch
      .mockResolvedValueOnce(response(429, "5"))
      .mockResolvedValueOnce(response(200));
    const request = prolificRequest("/participant-groups");

    await jest.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("online"));
    await jest.advanceTimersByTimeAsync(4999);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(request).resolves.toMatchObject({ status: 200 });
  });

  it("applies jitter to doubling backoff without a header", async () => {
    jest.spyOn(Math, "random").mockReturnValue(0);
    global.fetch
      .mockResolvedValueOnce(response(500))
      .mockResolvedValueOnce(response(500))
      .mockResolvedValueOnce(response(200));
    const request = prolificRequest("/participant-groups");

    await jest.advanceTimersByTimeAsync(799);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1599);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    await expect(request).resolves.toMatchObject({ status: 200 });
  });

  it("retries immediately on reconnect during local backoff", async () => {
    global.fetch
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(response(200));
    const request = prolificRequest("/participant-groups");

    await jest.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("online"));
    await expect(request).resolves.toMatchObject({ status: 200 });
    expect(jest.getTimerCount()).toBe(0);
  });

  it("returns a throttled response if Retry-After exceeds the timer limit", async () => {
    global.fetch.mockResolvedValue(response(429, "2147484"));
    const request = prolificRequest("/participant-groups");

    await jest.runAllTimersAsync();
    await expect(request).resolves.toMatchObject({ status: 429 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("stops after six GET attempts and returns the last response", async () => {
    global.fetch.mockResolvedValue(response(429));
    const request = prolificRequest("/participant-groups");
    await jest.runAllTimersAsync();
    await expect(request).resolves.toMatchObject({ status: 429 });
    expect(global.fetch).toHaveBeenCalledTimes(6);
  });

  it("allows a response just before the 25-second deadline", async () => {
    global.fetch.mockImplementation(
      (_url, { signal }) =>
        new Promise((resolve, reject) => {
          setTimeout(() => resolve(response(200)), 24999);
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const request = prolificRequest("/participant-groups");
    await jest.advanceTimersByTimeAsync(24999);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await expect(request).resolves.toMatchObject({ status: 200 });
  });

  it.each([
    ["Retry-After", () => Promise.resolve(response(429, "60"))],
    ["HTTP backoff", () => Promise.resolve(response(500))],
    ["network backoff", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])(
    "aborts during %s and clears the pending timer",
    async (_name, fetchOnce) => {
      const controller = new AbortController();
      global.fetch.mockImplementationOnce(fetchOnce);
      const request = prolificRequest("/participant-groups", {
        signal: controller.signal,
      });
      const rejection = expect(request).rejects.toMatchObject({
        name: "AbortError",
      });

      await jest.advanceTimersByTimeAsync(0);
      controller.abort();
      await jest.advanceTimersByTimeAsync(0);
      expect(jest.getTimerCount()).toBe(0);
      await rejection;
      expect(global.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("does not automatically retry a POST, even on 429", async () => {
    global.fetch.mockResolvedValue(response(429));
    const result = await prolificRequest("/studies", { method: "POST" });
    expect(result.status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it("retries a GET network failure and then succeeds", async () => {
    global.fetch
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(response(200));
    const request = prolificRequest("/users/me");
    await jest.advanceTimersByTimeAsync(1200);
    await expect(request).resolves.toMatchObject({ status: 200 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
  it("does not retry a programming or response-processing exception", async () => {
    global.fetch.mockRejectedValue(
      new ReferenceError("Response is not defined"),
    );
    await expect(prolificRequest("/users/me")).rejects.toThrow(
      "Response is not defined",
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it("does not retry caller cancellation", async () => {
    const controller = new AbortController();
    global.fetch
      .mockImplementationOnce((_url, options) => {
        const signal = options.signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("Cancelled", "AbortError")),
          );
        });
      })
      .mockResolvedValueOnce(response(200));
    const promise = prolificRequest("/users/me", {
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
