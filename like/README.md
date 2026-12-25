What the phone uses to look at an image itself ("more like this", also for a whole group).
- eye.onnx: vision half of TinyCLIP ViT-8M/16 (Microsoft, MIT licence), made smaller. 9 MB.
- map.bin: translates its answer + the colour fingerprint into the 128 numbers that feed/vec.bin and the library's like.bin use.
- ort*: onnxruntime-web 1.22 (Microsoft, MIT licence), runs the model.
- worker.js: gets image addresses, gives back 128 numbers for each. Runs beside the page so scrolling stays smooth.
The 128 numbers = CLIP B/32 (50%) + SigLIP 2 L (35%) + colour (15%), squeezed. Images are never sent anywhere.
