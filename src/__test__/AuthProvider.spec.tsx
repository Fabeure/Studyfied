import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import { act, renderHook, waitFor } from "@testing-library/react";
import { AuthProvider } from "../context/AuthProvider";
import useAuth from "../hooks/useAuth";

const api = `${process.env.VITE_BACKEND_API}/api/v1`;

const reply = (
  config: InternalAxiosRequestConfig,
  status: number,
  data: unknown = {}
) => {
  const response = { config, status, data, headers: {}, statusText: "" };
  return status < 400
    ? Promise.resolve(response)
    : Promise.reject(
        new AxiosError("failed", undefined, config, undefined, response)
      );
};

const loginAs = (accessToken: string, refreshToken: string) =>
  localStorage.setItem(
    "user",
    JSON.stringify({ accessToken, refreshToken, email: "a@b.c", userId: "1", name: "A" })
  );

const getFlashCards = () =>
  axios.get(`${api}/flashcards`, { headers: { Authorization: "Bearer old" } });

test("concurrent 401s share one refresh and retry with the new token", async () => {
  loginAs("old", "r1");
  let refreshes = 0;
  axios.defaults.adapter = (config) => {
    if (config.url === `${api}/authenticate/refresh`) {
      refreshes++;
      return reply(config, 200, { accessToken: "new", refreshToken: "r2" });
    }
    return reply(config, config.headers.Authorization === "Bearer new" ? 200 : 401);
  };
  const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

  let statuses: number[] = [];
  await act(async () => {
    const responses = await Promise.all([getFlashCards(), getFlashCards()]);
    statuses = responses.map((response) => response.status);
  });

  expect(statuses).toEqual([200, 200]);
  expect(refreshes).toBe(1);
  await waitFor(() => expect(result.current.user.refreshToken).toBe("r2"));
});

test("a failed refresh clears the session and prompts the login", async () => {
  loginAs("old", "revoked");
  axios.defaults.adapter = (config) => reply(config, 401);
  const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

  await act(async () => {
    await expect(getFlashCards()).rejects.toBeInstanceOf(AxiosError);
  });

  expect(result.current.user.accessToken).toBe("");
  expect(result.current.promptLogin).toBe(true);
});
