const form = document.querySelector("form");
if (form)
  form.onsubmit = (e) => {
    e.preventDefault();
    const value = form.querySelector("input").value.trim().toLowerCase();
    if (/^[a-f0-9]{1,12}$/.test(value)) location.replace("/" + value + "/");
  };
const viewer = document.querySelector("dialog");
if (viewer) {
  const img = viewer.querySelector("img");
  viewer.onclick = (e) => {
    if (e.target.closest("a")) return;
    viewer.close();
  };
  viewer.onclose = () => img.removeAttribute("src");
  for (const link of document.querySelectorAll(".photo")) {
    link.onclick = (e) => {
      e.preventDefault();
      img.src = link.href;
      img.alt = link.firstElementChild.alt;
      viewer.querySelector("a").href = link.href.replace(
        "/view/",
        "/download/",
      );
      viewer.showModal();
    };
  }
}
