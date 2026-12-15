# Modelos OCR incluidos

Esta carpeta contiene los modelos de reconocimiento de texto de **PaddleOCR
PP-OCRv6** (variante *small*), publicados por PaddlePaddle:

- `pp-ocrv6_small_det.onnx` — detección de texto.
- `pp-ocrv6_small_rec.onnx` — reconocimiento de texto (50 idiomas, incluido español).
- `ppocrv6_dict.txt` — diccionario de caracteres.

Los modelos se ejecutan localmente con el crate [`oar-ocr`](https://github.com/GreatV/oar-ocr)
y ONNX Runtime. No se envían imágenes ni texto a ningún servidor.

## Licencias y atribución

- PaddleOCR y los modelos PP-OCRv6: **Apache License 2.0**
  (<https://github.com/PaddlePaddle/PaddleOCR>).
- `oar-ocr`: **Apache License 2.0**
  (<https://github.com/GreatV/oar-ocr>).
- ONNX Runtime: **MIT License**
  (<https://github.com/microsoft/onnxruntime>).

Los pesos originales son propiedad de Baidu/PaddlePaddle y sus respectivos
titulares; se redistribuyen bajo los términos de la licencia Apache 2.0.
