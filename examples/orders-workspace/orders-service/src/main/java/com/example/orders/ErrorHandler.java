package com.example.orders;

@RestControllerAdvice
public class ErrorHandler {
    @ExceptionHandler(OrderNotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ErrorDto notFound(OrderNotFoundException e) {
        return new ErrorDto("ORDER_NOT_FOUND");
    }

    @ExceptionHandler(LimitExceededException.class)
    public ResponseEntity<ErrorDto> limit(LimitExceededException e) {
        return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).body(new ErrorDto("LIMIT"));
    }
}
