What the phone uses to look at an image itself ("more like this", also for a whole group).
- eye.onnx: vision half of TinyCLIP ViT-40M/32 (Microsoft, MIT licence), made smaller. 45 MB, downloaded once.
- map.bin: turns its answer + the colour fingerprint into 192 numbers. scale.bin: how much each number varies, used for scoring.
- ort*: onnxruntime-web 1.22 (Microsoft, MIT licence), runs the model.
- worker.js: gets image addresses, gives back 192 numbers for each. Runs beside the page so scrolling stays smooth.
tools/eye.py makes the same numbers on the GitHub machine for feed/vec.bin and the library's like.bin. Images are never sent anywhere.
How a group is scored: what makes it different from ordinary pictures (LIKE.model in app.js). Tested on 27 boards made by people, half of each hidden among 5,000+ others: 56% of the top 10 right, the version before got 35%.
