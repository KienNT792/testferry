package org.hamcrest;
public abstract class TypeSafeMatcher<T> { protected abstract boolean matchesSafely(T item); }
