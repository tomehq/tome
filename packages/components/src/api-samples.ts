import type { RequestData } from "./api-request.js";

const quote = (s: string) => JSON.stringify(s);
const shell = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

function curl({ method, url, headers, body, parts }: RequestData) {
  const verb = method === "HEAD" ? "--head" : "-X " + method;
  const lines = ["curl " + verb + " " + shell(url) + " --globoff"];
  for (const [name, value] of Object.entries(headers)) lines.push("-H " + shell(name + ": " + value));
  if (body !== undefined)
    lines.push((body.startsWith("@") || /[\r\n]/.test(body) ? "--data-raw " : "-d ") + shell(body));
  for (const { name, value, file } of parts ?? []) {
    lines.push(file ? "-F " + shell(name + "=@path/to/file") : "--form-string " + shell(name + "=" + value));
  }
  return lines.join(" \\\n  ");
}

function javascript({ method, url, headers, body, parts }: RequestData) {
  const lines = [];
  if (parts) {
    if (parts.some((p) => p.file)) lines.push('import { openAsBlob } from "node:fs";');
    lines.push("const form = new FormData();");
    for (const { name, value, file } of parts) {
      lines.push(
        "form.append(" +
          quote(name) +
          ", " +
          (file ? 'await openAsBlob("path/to/file"), "file"' : quote(value)) +
          ");"
      );
    }
  }
  lines.push("const response = await fetch(" + quote(url) + ", {", "  method: " + quote(method) + ",");
  if (Object.keys(headers).length)
    lines.push("  headers: " + JSON.stringify(headers, null, 2).replace(/\n/g, "\n  ") + ",");
  if (parts || body !== undefined) lines.push("  body: " + (parts ? "form" : quote(body!)) + ",");
  lines.push("});");
  if (method === "HEAD") return [...lines, "console.log(response.headers);"].join("\n");
  lines.push(
    'const data = response.status !== 204 && response.headers.get("content-type")?.includes("json")',
    "  ? await response.json() : await response.text();",
    "console.log(data);"
  );
  return lines.join("\n");
}

function python({ method, url, headers, body, parts }: RequestData) {
  const lines = ["import requests"];
  if (parts?.some((p) => p.file)) lines.push("from pathlib import Path");
  lines.push("", "response = requests." + method.toLowerCase() + "(", "    " + quote(url) + ",");
  if (Object.keys(headers).length)
    lines.push("    headers=" + JSON.stringify(headers, null, 4).replace(/\n/g, "\n    ") + ",");
  if (body !== undefined) lines.push("    data=" + quote(body) + '.encode("utf-8"),');
  if (parts) {
    lines.push("    files=[");
    for (const { name, value, file } of parts) {
      lines.push(
        "        (" +
          quote(name) +
          ", (" +
          (file ? '"file", Path("path/to/file").read_bytes()' : "None, " + quote(value)) +
          ")),"
      );
    }
    lines.push("    ],");
  }
  lines.push(
    ")",
    'print(response.json() if response.content and "json" in response.headers.get("Content-Type", "") else response.text)'
  );
  return lines.join("\n");
}

function go({ method, url, headers, body, parts }: RequestData) {
  const imports = ["io", "log", "net/http", "os"];
  const lines: string[] = [];
  let payload = "nil";
  if (parts) {
    imports.push("bytes", "mime/multipart");
    lines.push("var body bytes.Buffer", "form := multipart.NewWriter(&body)");
    for (const { name, value, file } of parts) {
      if (file) {
        lines.push(
          "{",
          '    data, err := os.ReadFile("path/to/file")',
          "    check(err)",
          "    part, err := form.CreateFormFile(" + quote(name) + ', "file")',
          "    check(err)",
          "    _, err = part.Write(data)",
          "    check(err)",
          "}"
        );
      } else lines.push("check(form.WriteField(" + quote(name) + ", " + quote(value) + "))");
    }
    lines.push("check(form.Close())");
    payload = "&body";
  } else if (body !== undefined) {
    imports.push("strings");
    payload = "strings.NewReader(" + quote(body) + ")";
  }
  lines.push(
    "req, err := http.NewRequest(" + quote(method) + ", " + quote(url) + ", " + payload + ")",
    "check(err)"
  );
  if (parts) lines.push('req.Header.Set("Content-Type", form.FormDataContentType())');
  for (const [name, value] of Object.entries(headers))
    lines.push("req.Header.Set(" + quote(name) + ", " + quote(value) + ")");
  lines.push(
    "client := &http.Client{}",
    "resp, err := client.Do(req)",
    "check(err)",
    "defer resp.Body.Close()",
    "_, err = io.Copy(os.Stdout, resp.Body)",
    "check(err)"
  );
  return [
    "package main",
    "",
    "import (",
    ...imports.sort().map((s) => "    " + quote(s)),
    ")",
    "",
    "func check(err error) {",
    "    if err != nil { log.Fatal(err) }",
    "}",
    "",
    "func main() {",
    ...lines.map((s) => "    " + s),
    "}",
  ].join("\n");
}

export function standardSamples(request: RequestData) {
  return [
    { language: "curl", label: "cURL", code: curl(request) },
    { language: "javascript", label: "JavaScript", code: javascript(request) },
    { language: "python", label: "Python", code: python(request) },
    { language: "go", label: "Go", code: go(request) },
  ];
}

// The JDK HTTP client doesn't encode multipart. Let OkHttp create the boundary.
function javaMultipart({ method, url, headers, parts }: RequestData) {
  const lines = [
    "// Requires OkHttp (okhttp3)",
    "import java.io.File;",
    "import okhttp3.*;",
    "",
    "class Example {",
    "  public static void main(String[] args) throws Exception {",
    "    var form = new MultipartBody.Builder().setType(MultipartBody.FORM);",
  ];
  for (const { name, value, file } of parts ?? []) {
    const part = file
      ? '"file", RequestBody.create(new File("path/to/file"), MediaType.get("application/octet-stream"))'
      : quote(value);
    lines.push("    form.addFormDataPart(" + quote(name) + ", " + part + ");");
  }
  lines.push("    var request = new Request.Builder().url(" + quote(url) + ")");
  for (const [name, value] of Object.entries(headers)) {
    lines.push("        .header(" + quote(name) + ", " + quote(value) + ")");
  }
  lines.push(
    "        .method(" + quote(method) + ", form.build()).build();",
    "    try (var response = new OkHttpClient().newCall(request).execute()) {",
    "      System.out.println(response.body().string());",
    "    }",
    "  }",
    "}"
  );
  return lines.join("\n");
}

function java({ method, url, headers, body }: RequestData) {
  const lines = [
    "import java.net.URI;",
    "import java.net.http.*;",
    "",
    "class Example {",
    "  public static void main(String[] args) throws Exception {",
  ];
  const payload = body === undefined ? "noBody()" : "ofString(" + quote(body) + ")";
  lines.push("    var request = HttpRequest.newBuilder(URI.create(" + quote(url) + "))");
  for (const [name, value] of Object.entries(headers))
    lines.push("        .header(" + quote(name) + ", " + quote(value) + ")");
  lines.push(
    "        .method(" + quote(method) + ", HttpRequest.BodyPublishers." + payload + ")",
    "        .build();",
    "    var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());",
    "    System.out.println(response.body());",
    "  }",
    "}"
  );
  return lines.join("\n");
}

function csharp({ method, url, headers, body, parts }: RequestData) {
  const lines = [
    "using System;",
    "using System.IO;",
    "using System.Net.Http;",
    "using System.Text;",
    "",
    "using var client = new HttpClient();",
    "using var request = new HttpRequestMessage(new HttpMethod(" + quote(method) + "), " + quote(url) + ");",
  ];
  if (parts) {
    lines.push("var form = new MultipartFormDataContent();");
    for (const { name, value, file } of parts) {
      lines.push(
        file
          ? 'form.Add(new StreamContent(File.OpenRead("path/to/file")), ' + quote(name) + ', "file");'
          : "form.Add(new StringContent(" + quote(value) + "), " + quote(name) + ");"
      );
    }
    lines.push("request.Content = form;");
  } else if (body !== undefined)
    lines.push("request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(" + quote(body) + "));");
  for (const [name, value] of Object.entries(headers)) {
    if (name === "Content-Type" && !parts && body === undefined)
      lines.push("request.Content = new ByteArrayContent(Array.Empty<byte>());");
    const target = name === "Content-Type" ? "request.Content" : "request";
    lines.push(target + ".Headers.TryAddWithoutValidation(" + quote(name) + ", " + quote(value) + ");");
  }
  lines.push(
    "using var response = await client.SendAsync(request);",
    "Console.WriteLine(await response.Content.ReadAsStringAsync());"
  );
  return lines.join("\n");
}

export function allSamples(request: RequestData) {
  return [
    ...standardSamples(request),
    { language: "java", label: "Java", code: request.parts ? javaMultipart(request) : java(request) },
    { language: "csharp", label: "C#", code: csharp(request) },
  ];
}
