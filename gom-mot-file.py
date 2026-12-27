"""Gộp web/ thành một file web-xem-thu.html để mở nhanh hoặc gửi cho người khác xem."""
import pathlib, re
root = pathlib.Path(__file__).resolve().parent
html = (root / "web/index.html").read_text("utf8")
html = html.replace('<link rel="stylesheet" href="style.css">', "<style>\n" + (root / "web/style.css").read_text("utf8") + "</style>")
html = re.sub(r'<script src="([\w.]+)"></script>', lambda m: "<script>\n" + (root / "web" / m[1]).read_text("utf8").replace("</script", "<\\/script") + "</script>", html)
html = re.sub(r'(supabase(?:Url|AnonKey)\s*:\s*)"[^"]*"', r'\1""', html)  # bản xem thử luôn dùng dữ liệu mẫu, không đụng tới cloud thật
(root / "web-xem-thu.html").write_text(html, "utf8")
print("web-xem-thu.html", len(html), "ký tự")
